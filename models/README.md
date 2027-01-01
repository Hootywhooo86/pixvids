# Models that run on the device

| File | Finds | From |
|---|---|---|
| `yunet.onnx` | Where faces are, and their eyes, nose and mouth | [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) by Shiqi Yu, MIT License. Changed: the picture size is free instead of fixed at 640 × 640 |
| `yamnet.onnx` | 521 kinds of sound, of which Pixvids uses laughter, applause, cheering and music | [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) by Google, Apache License 2.0, as converted to ONNX by [audiojs/yamnet](https://github.com/audiojs/yamnet) |

Neither says who someone is. ONNX Runtime runs them as WebAssembly, so the same files work on Windows, Linux and Android.

## YuNet

MIT License. Copyright (c) 2020 Shiqi Yu <shiqi.yu@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## YAMNet

Copyright The TensorFlow Authors. Licensed under the Apache License, Version 2.0: https://www.apache.org/licenses/LICENSE-2.0
