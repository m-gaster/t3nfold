#!/bin/sh
# Downloads the local speech models into models/ and checks them. Safe to run again.
set -eu
mkdir -p "$(dirname "$0")/../models"
cd "$(dirname "$0")/../models"
from=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models
asr=sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8
sums="32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775  $asr.tar.bz2
9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6  silero_vad.onnx"
echo "$sums" | shasum -a 256 -c - >/dev/null 2>&1 || curl -fL --remote-name-all "$from/$asr.tar.bz2" "$from/silero_vad.onnx"
echo "$sums" | shasum -a 256 -c -
tar xjf "$asr.tar.bz2"
