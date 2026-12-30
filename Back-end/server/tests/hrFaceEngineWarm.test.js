/**
 * Loading the face model ahead of the first punch: it must never break or hold
 * up the status screen that triggers it, and must not load the model twice.
 */
import { jest } from '@jest/globals';

const createOnnxEngine = jest.fn();
jest.unstable_mockModule('../services/hr/face/engines/onnxEngine.js', () => ({ createOnnxEngine }));

const tick = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => { setImmediate(r); }); };
const fresh = async () => {
  jest.resetModules();
  jest.unstable_mockModule('../services/hr/face/engines/onnxEngine.js', () => ({ createOnnxEngine }));
  return import('../services/hr/face/engine.js');
};

describe('warmFaceEngine', () => {
  const before = process.env.HR_FACE_ENGINE;
  beforeEach(() => { delete process.env.HR_FACE_ENGINE; createOnnxEngine.mockReset(); });
  afterAll(() => { if (before === undefined) delete process.env.HR_FACE_ENGINE; else process.env.HR_FACE_ENGINE = before; });

  test('many status calls load the model once, and the punch uses that same engine', async () => {
    const engine = { version: 'x' };
    createOnnxEngine.mockResolvedValue(engine);
    const { warmFaceEngine, getFaceEngine } = await fresh();
    warmFaceEngine(); warmFaceEngine();
    expect(createOnnxEngine).not.toHaveBeenCalled(); // the caller answers first
    await tick();
    warmFaceEngine();
    expect(await getFaceEngine()).toBe(engine);
    expect(createOnnxEngine).toHaveBeenCalledTimes(1);
  });

  test('a failed load is quiet, and the punch tries again', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    createOnnxEngine.mockRejectedValueOnce(new Error('model missing')).mockResolvedValueOnce({ version: 'x' });
    const { warmFaceEngine, getFaceEngine } = await fresh();
    expect(() => warmFaceEngine()).not.toThrow();
    await tick();
    expect(await getFaceEngine()).toEqual({ version: 'x' });
    log.mockRestore();
  });
});
