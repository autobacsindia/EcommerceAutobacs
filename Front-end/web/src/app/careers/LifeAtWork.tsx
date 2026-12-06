import Image from 'next/image';
import {
  CULTURE_INTRO,
  CULTURE_MOMENTS,
  CULTURE_VALUES,
  type CultureMoment,
  type CultureValue,
} from './cultureMoments';

/**
 * The "Life at Autobacs" culture section on /careers.
 *
 * Pure presentational — content comes from `cultureMoments.ts` (swap in real photos
 * there). Every card's media box has a fixed aspect ratio, so a photo loading
 * late never shifts the page.
 */
interface Props {
  moments?: CultureMoment[];
  values?: CultureValue[];
}

function MomentCard({ moment }: { moment: CultureMoment }) {
  const [from, to] = moment.tint;
  return (
    <li className="rv-life-card">
      <div
        className="rv-life-media"
        style={moment.image ? undefined : { background: `linear-gradient(135deg, ${from}, ${to})` }}
      >
        {moment.image ? (
          <Image
            src={moment.image.src}
            alt={moment.image.alt}
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 400px"
            className="rv-life-img"
          />
        ) : (
          <span className="rv-life-emoji" aria-hidden="true">
            {moment.emoji}
          </span>
        )}
      </div>
      <div className="rv-life-body">
        <span className="rv-life-when">{moment.when}</span>
        <h3 className="rv-life-title">{moment.title}</h3>
        <p className="rv-life-blurb">{moment.blurb}</p>
      </div>
    </li>
  );
}

export default function LifeAtWork({ moments = CULTURE_MOMENTS, values = CULTURE_VALUES }: Props) {
  if (moments.length === 0 && values.length === 0) return null;
  return (
    <section id="rv-life" className="rv-life rv-section-pad rv-band" aria-labelledby="rv-life-heading">
      <div className="rv-life-wrap">
        <span className="rv-life-eyebrow">{CULTURE_INTRO.eyebrow}</span>
        <h2 id="rv-life-heading" className="rv-life-h2">
          {CULTURE_INTRO.heading}
        </h2>
        <p className="rv-life-lead">{CULTURE_INTRO.lead}</p>

        {moments.length > 0 && (
          <ul className="rv-life-grid" aria-label="Team moments">
            {moments.map((m) => (
              <MomentCard key={m.id} moment={m} />
            ))}
          </ul>
        )}

        {values.length > 0 && (
          <div className="rv-life-values">
            <h3 className="rv-life-values-head">What it’s like to work here</h3>
            <ul className="rv-life-values-grid">
              {values.map((v) => (
                <li key={v.title} className="rv-life-value">
                  <strong>{v.title}</strong>
                  <span>{v.body}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
