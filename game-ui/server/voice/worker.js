// The voice model runs here, in a worker thread, and never on the game server's main thread. onnxruntime-node 1.21
// runs a model synchronously under its Promise, so on the main thread every line would stop the whole server for
// seconds: no other request (not even /api/status), no closed connection, no timer would be handled meanwhile.
// (Found in the desktop build, 2026-11-29: a reused connection was reset during a line, and a request the page had
// dropped was still made, because its close event came too late.)
//
// Messages from index.js, one synth at a time:
//   { type: 'load', threads }          -> { type: 'ready' }  or  { type: 'failed', message }
//   { type: 'synth', id, text, cast }  -> { type: 'done', id, audio: Float32Array }  or  { type: 'error', id, message }
import { parentPort } from 'node:worker_threads';
import { createKokoro } from './kokoro.js';

let tts = null;

parentPort.on('message', async (m) => {
  if (m?.type === 'load') {
    try {
      tts = await createKokoro({ threads: m.threads });
      parentPort.postMessage({ type: 'ready' });
    } catch (err) {
      parentPort.postMessage({ type: 'failed', message: err?.message || String(err) });
    }
    return;
  }
  if (m?.type === 'synth') {
    try {
      if (!tts) throw new Error('the voice model is not loaded');
      const audio = await tts.synth(m.text, m.cast);
      parentPort.postMessage({ type: 'done', id: m.id, audio }); // copied, not transferred: ONNX Runtime owns the buffer
    } catch (err) {
      parentPort.postMessage({ type: 'error', id: m.id, message: err?.message || String(err) });
    }
  }
});
