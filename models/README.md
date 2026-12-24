# The neural networks that come with the page

They run on the device through ONNX Runtime Web. The page checks each file against the size and SHA-256 pinned in
`src/js/ears.js` and `src/js/parts.js` before using it, so a file that is changed here must be changed there too
(`test/runtime.test.mjs` tells when it is not).

| File | What it hears | From |
| --- | --- | --- |
| `beats.onnx` (5.5 MB) | the beat, and the first beat of each bar | Beat This!, the "small" model (Foscarin, Schlüter and Widmer, ISMIR 2024), as exported in `jenila-ai/beat-this-small0-onnx` on Hugging Face |
| `chords.onnx` (5.1 MB) | the chords | ChordMini's "2E1D" ChordNet (`ptnghia-j/ChordMini` on GitHub), as exported in `musetric/chordmini-onnx` on Hugging Face |
| `key.onnx` (0.3 MB) | the key | S-KEY by Deezer (`deezer/skey` on GitHub), as exported in `musetric/skey-onnx` on Hugging Face, unchanged |
| `parts.onnx` (0.7 MB) | nothing by itself: it is the wiring of the splitting model, without its weights | HTDemucs, six parts, by Alexandre Défossez and Meta, as exported in `Ryan5453/unblend` on Hugging Face |

## How they were made ready

`beats.onnx` and `chords.onnx` are the exports named above made smaller by `tools/shrink.py`: the weights are kept in
half precision and widened again as they are loaded, and big tables of indexes that only turned a table on its side are
plain transposes again. The scores they give stay the same to within the rounding of half precision.

    python tools/shrink.py beat_this_small0.onnx models/beats.onnx
    python tools/shrink.py chordnet.onnx models/chords.onnx

`parts.onnx` is the published `htdemucs_6s_fp16.onnx` with its largest attention steps worked a block at a time, which
asks for under half the memory at once and gives the same answers. Its weights are not here: it reads them out of the
published file, which the browser fetches from Hugging Face.

    python tools/parts_graph.py htdemucs_6s_fp16.onnx models/parts.onnx

## Licences

`beats.onnx`, `chords.onnx` and `key.onnx` are under the MIT licence:

- Beat This!: Copyright (c) 2024 Institute of Computational Perception, JKU Linz, Austria
- ChordMini: Copyright (c) 2026 ChordMini contributors
- S-KEY: Copyright (c) 2019-present, Deezer SA

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

The code of Demucs is under the MIT licence too (Copyright (c) Meta Platforms, Inc. and affiliates), and so is that of
Unblend, which exported it. Meta published the trained weights without saying under what terms they may be used; they
are not in this repository. Someone who wants to sell a product built on this should look into that first.
