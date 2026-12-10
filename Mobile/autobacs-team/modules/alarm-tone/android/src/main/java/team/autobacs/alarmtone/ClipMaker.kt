package team.autobacs.alarmtone

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Cuts [startMs, startMs + lengthMs) out of any song the phone can play (mp3,
 * m4a/aac, ogg, flac, wav…) and writes it as a 16-bit PCM WAV — the one format
 * every Android notification channel plays. Short fades at both ends so the
 * alarm never starts or stops with a click.
 */
object ClipMaker {
  private const val TIMEOUT_US = 10_000L
  private const val FADE_IN_MS = 40
  private const val FADE_OUT_MS = 400

  fun make(context: Context, source: Uri, startMs: Long, lengthMs: Long, out: File) {
    val extractor = MediaExtractor()
    var codec: MediaCodec? = null
    try {
      extractor.setDataSource(context, source, null)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: throw IllegalArgumentException("This file has no sound in it.")
      extractor.selectTrack(track)
      val format = extractor.getTrackFormat(track)
      val mime = format.getString(MediaFormat.KEY_MIME)!!
      var sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
      var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      var floatPcm = false

      val startUs = startMs * 1000
      val endUs = startUs + lengthMs * 1000
      extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)

      val dec = MediaCodec.createDecoderByType(mime)
      codec = dec
      dec.configure(format, null, null, 0)
      dec.start()

      val pcm = ByteArrayOutputStream()
      val info = MediaCodec.BufferInfo()
      var inputDone = false
      var outputDone = false
      var wantedFrames = -1L
      var writtenFrames = 0L

      while (!outputDone) {
        if (!inputDone) {
          val i = dec.dequeueInputBuffer(TIMEOUT_US)
          if (i >= 0) {
            val buf = dec.getInputBuffer(i)!!
            val n = extractor.readSampleData(buf, 0)
            if (n < 0 || extractor.sampleTime > endUs) {
              dec.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              dec.queueInputBuffer(i, 0, n, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
        val o = dec.dequeueOutputBuffer(info, TIMEOUT_US)
        if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          val f = dec.outputFormat
          sampleRate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
          channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
          floatPcm = f.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
            f.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
        } else if (o >= 0) {
          if (wantedFrames < 0) wantedFrames = lengthMs * sampleRate / 1000
          if (info.size > 0) {
            val buf = dec.getOutputBuffer(o)!!
            buf.position(info.offset)
            buf.limit(info.offset + info.size)
            val shorts = toShorts(buf, floatPcm)
            val frames = shorts.size / channels
            // Drop the part before the chosen start (the seek lands on an earlier sync point).
            val skip = if (info.presentationTimeUs < startUs) {
              ((startUs - info.presentationTimeUs) * sampleRate / 1_000_000L).toInt().coerceIn(0, frames)
            } else 0
            val take = minOf(frames - skip, (wantedFrames - writtenFrames).toInt()).coerceAtLeast(0)
            if (take > 0) {
              val bytes = ByteBuffer.allocate(take * channels * 2).order(ByteOrder.LITTLE_ENDIAN)
              for (k in skip * channels until (skip + take) * channels) bytes.putShort(shorts[k])
              pcm.write(bytes.array())
              writtenFrames += take
            }
          }
          dec.releaseOutputBuffer(o, false)
          if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0 || (wantedFrames in 1..writtenFrames)) {
            outputDone = true
          }
        }
      }

      val data = pcm.toByteArray()
      if (data.isEmpty()) throw IllegalArgumentException("Nothing to play from that point. Pick an earlier start.")
      fade(data, sampleRate, channels)
      out.parentFile?.mkdirs()
      FileOutputStream(out).use { os ->
        os.write(wavHeader(data.size, sampleRate, channels))
        os.write(data)
      }
    } finally {
      try { codec?.stop() } catch (_: Exception) {}
      codec?.release()
      extractor.release()
    }
  }

  private fun toShorts(buf: ByteBuffer, floatPcm: Boolean): ShortArray {
    val b = buf.slice().order(ByteOrder.nativeOrder())
    return if (floatPcm) {
      val f = b.asFloatBuffer()
      ShortArray(f.remaining()) { (f.get(it).coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort() }
    } else {
      val s = b.asShortBuffer()
      ShortArray(s.remaining()).also { s.get(it) }
    }
  }

  /** Linear fade-in/out on 16-bit little-endian PCM, in place. */
  private fun fade(data: ByteArray, sampleRate: Int, channels: Int) {
    val bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
    val frames = data.size / (2 * channels)
    val fin = minOf(frames, sampleRate * FADE_IN_MS / 1000)
    val fout = minOf(frames, sampleRate * FADE_OUT_MS / 1000)
    fun scale(frame: Int, gain: Float) {
      for (c in 0 until channels) {
        val at = (frame * channels + c) * 2
        bb.putShort(at, (bb.getShort(at) * gain).toInt().toShort())
      }
    }
    for (f in 0 until fin) scale(f, f.toFloat() / fin)
    for (f in 0 until fout) scale(frames - 1 - f, f.toFloat() / fout)
  }

  private fun wavHeader(dataSize: Int, sampleRate: Int, channels: Int): ByteArray {
    val byteRate = sampleRate * channels * 2
    return ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
      put("RIFF".toByteArray()); putInt(36 + dataSize); put("WAVE".toByteArray())
      put("fmt ".toByteArray()); putInt(16); putShort(1); putShort(channels.toShort())
      putInt(sampleRate); putInt(byteRate); putShort((channels * 2).toShort()); putShort(16)
      put("data".toByteArray()); putInt(dataSize)
    }.array()
  }
}
