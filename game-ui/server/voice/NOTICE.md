# Third-party notices: character voices

The character voices (`server/voice/`, `public/js/voice.js`) use the following. All are used unmodified except where noted.

| Component | Use | License | Source |
|---|---|---|---|
| Kokoro-82M v1.0 (hexgrad) | the speech model and its voices (`model/`, `voices/`) | Apache-2.0 | https://huggingface.co/hexgrad/Kokoro-82M |
| kokoro-onnx (thewh1teagle) | the ONNX export the model file is made from, and its vocabulary (`model/vocab.json`) | MIT | https://github.com/thewh1teagle/kokoro-onnx |
| kokoro-js 1.2.1 (hexgrad, Xenova) | the voice files (`voices/*.bin`); `kokoro.js` adapts its text normalization and phoneme fixes | Apache-2.0 | https://www.npmjs.com/package/kokoro-js |
| onnxruntime-node 1.21.0 (Microsoft) | runs the model | MIT | https://github.com/microsoft/onnxruntime |
| phonemizer 1.2.1 (Xenova) | text to phonemes; bundles espeak-ng compiled to WebAssembly | Apache-2.0 (package); espeak-ng is GPL-3.0-or-later | https://www.npmjs.com/package/phonemizer, https://github.com/espeak-ng/espeak-ng |

Modified: `model/kokoro-82m-v1.0-q8w.onnx` is the kokoro-onnx v1.0 model with its weights stored as int8/fp16
(`tools/shrink-kokoro.py`); it computes the same graph in fp32.
