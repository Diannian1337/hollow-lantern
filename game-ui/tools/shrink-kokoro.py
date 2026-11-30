# Makes server/voice/model/kokoro-82m-v1.0-q8w.onnx (about 100 MB) from the fp32 Kokoro v1.0 model (325 MB).
#
#   pip install onnx numpy
#   curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
#   python tools/shrink-kokoro.py kokoro-v1.0.onnx server/voice/model/kokoro-82m-v1.0-q8w.onnx
#
# The weights are only STORED smaller; the model still computes in fp32, at fp32 speed:
#   - Conv, ConvTranspose and Gemm weights: int8 with one fp32 scale per output channel
#   - every other float weight of 1024+ values (LSTM, MatMul...): fp16
# Each one is turned back into fp32 by a Cast (and a Mul by its scale) on constants, which ONNX Runtime folds
# away when the model loads. Measured on 6 lines: same speed as fp32; log-spectral distance to the fp32 audio
# about 4 dB (the official int8 model: about 12 dB, and slower on the CPU). The file stays under GitHub's 100 MiB.
import collections
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

src, dst = sys.argv[1], sys.argv[2]
model = onnx.load(src)
graph = model.graph

users = collections.defaultdict(list)  # initializer name -> [(op type, input index)]
for node in graph.node:
    for i, name in enumerate(node.input):
        users[name].append((node.op_type, i))

inits, nodes, n8, n16 = [], [], 0, 0
for init in graph.initializer:
    arr = numpy_helper.to_array(init)
    name = init.name
    ops = {op for op, _ in users[name]}
    is_weight = users[name] and all(op in ('Conv', 'ConvTranspose', 'Gemm') and i == 1 for op, i in users[name])
    if init.data_type != TensorProto.FLOAT or arr.size < 1024:
        inits.append(init)
        continue
    if not is_weight or arr.ndim < 2:
        inits.append(numpy_helper.from_array(arr.astype(np.float16), name + '__h'))
        nodes.append(helper.make_node('Cast', [name + '__h'], [name], to=TensorProto.FLOAT, name=name + '__hc'))
        n16 += 1
        continue
    # Output channels: axis 1 for ConvTranspose, 0 for Conv and Gemm (transB=1 in this model)
    axis = 1 if 'ConvTranspose' in ops else 0
    reduce = tuple(i for i in range(arr.ndim) if i != axis)
    scale = (np.abs(arr).max(axis=reduce, keepdims=True) / 127.0).astype(np.float32)
    scale[scale == 0] = 1.0
    q = np.clip(np.round(arr / scale), -127, 127).astype(np.int8)
    inits += [numpy_helper.from_array(q, name + '__q'), numpy_helper.from_array(scale, name + '__s')]
    nodes += [helper.make_node('Cast', [name + '__q'], [name + '__f'], to=TensorProto.FLOAT, name=name + '__cast'),
              helper.make_node('Mul', [name + '__f', name + '__s'], [name], name=name + '__mul')]
    n8 += 1

del graph.initializer[:]
graph.initializer.extend(inits)
for node in reversed(nodes):
    graph.node.insert(0, node)
onnx.save(model, dst)
print(f'int8: {n8} weights, fp16: {n16} weights -> {dst}')
