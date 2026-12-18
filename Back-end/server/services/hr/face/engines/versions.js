/**
 * Each face engine's version, kept apart from the engines so the status screen
 * can tell "this setup was made by an older engine" WITHOUT loading the model.
 * A template stores the version it was made with; a mismatch means re-enrol.
 */
export const ONNX_ENGINE_VERSION = 'yunet2023mar+sface2021dec';
export const FAKE_ENGINE_VERSION = 'fake-v1';
