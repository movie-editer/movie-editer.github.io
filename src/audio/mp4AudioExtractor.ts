import { createFile, type MP4BoxBuffer, type Movie, type Sample } from 'mp4box';

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

/**
 * Checks whether the file looks like an MP4 / ISO BMFF container (by extension, MIME, or `ftyp` magic bytes).
 */
export function isMp4LikeFile(file: File, arrayBuffer: ArrayBuffer): boolean {
  const lower = file.name.toLowerCase();
  if (
    lower.endsWith('.mp4') ||
    lower.endsWith('.m4v') ||
    lower.endsWith('.mov') ||
    lower.endsWith('.m4a') ||
    file.type === 'video/mp4' ||
    file.type === 'video/quicktime'
  ) {
    return true;
  }

  if (arrayBuffer.byteLength >= 8) {
    const view = new Uint8Array(arrayBuffer, 4, 4);
    if (view[0] === 0x66 && view[1] === 0x74 && view[2] === 0x79 && view[3] === 0x70) {
      // "ftyp"
      return true;
    }
  }
  return false;
}

interface ExtractedMp4Audio {
  codec: string;
  sampleRate: number;
  channelCount: number;
  timescale: number;
  description?: Uint8Array;
  samples: Sample[];
}

function getAudioSpecificConfig(mp4File: ReturnType<typeof createFile>, trackId: number): Uint8Array | undefined {
  try {
    const trak = mp4File.getTrackById(trackId);
    const entries = trak?.mdia?.minf?.stbl?.stsd?.entries;
    if (!entries || entries.length === 0) return undefined;
    const entry = entries[0] as unknown as {
      esds?: {
        esd?: {
          descs?: Array<{
            descs?: Array<{ data?: Uint8Array }>;
            data?: Uint8Array;
          }>;
        };
      };
    };
    const decConfig = entry.esds?.esd?.descs?.[0];
    const decSpecific = decConfig?.descs?.[0];
    if (decSpecific?.data && decSpecific.data.byteLength > 0) {
      return new Uint8Array(decSpecific.data);
    }
  } catch {
    // Optional; proceed without description
  }
  return undefined;
}

function demuxMp4Audio(arrayBuffer: ArrayBuffer): Promise<ExtractedMp4Audio> {
  return new Promise((resolve, reject) => {
    const mp4File = createFile();
    let audioTrackId: number | null = null;
    let codec = '';
    let sampleRate = 44100;
    let channelCount = 2;
    let timescale = 44100;
    let expectedSamples = 0;
    let description: Uint8Array | undefined;
    const collected: Sample[] = [];
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      resolve({
        codec,
        sampleRate,
        channelCount,
        timescale,
        description,
        samples: collected,
      });
    };

    mp4File.onError = (_module: string, message: string) => {
      if (settled) return;
      settled = true;
      reject(new Error(`MP4の解析に失敗しました: ${message}`));
    };

    mp4File.onReady = (info: Movie) => {
      if (!info.audioTracks || info.audioTracks.length === 0) {
        if (!settled) {
          settled = true;
          reject(new Error('このMP4ファイルには音声トラックが含まれていません。'));
        }
        return;
      }

      const track = info.audioTracks[0];
      audioTrackId = track.id;
      codec = track.codec;
      sampleRate = track.audio?.sample_rate ?? 44100;
      channelCount = track.audio?.channel_count ?? 2;
      timescale = track.timescale || sampleRate;
      expectedSamples = track.nb_samples || 0;
      description = getAudioSpecificConfig(mp4File, track.id);

      mp4File.setExtractionOptions(track.id, null, {
        nbSamples: Math.max(expectedSamples, 4096),
      });
      mp4File.start();
    };

    mp4File.onSamples = (id: number, _user: unknown, samples: Sample[]) => {
      if (id !== audioTrackId) return;
      for (const s of samples) {
        collected.push(s);
      }
      if (expectedSamples > 0 && collected.length >= expectedSamples) {
        finish();
      }
    };

    try {
      const mp4Buf = arrayBuffer.slice(0) as MP4BoxBuffer;
      mp4Buf.fileStart = 0;
      mp4File.appendBuffer(mp4Buf);
      mp4File.flush();

      // If flush completed and we have samples, resolve on next microtask
      queueMicrotask(() => {
        if (!settled) {
          if (collected.length > 0) {
            finish();
          } else {
            settled = true;
            reject(new Error('MP4ファイルから音声サンプルを抽出できませんでした。'));
          }
        }
      });
    } catch (err) {
      if (!settled) {
        settled = true;
        reject(err instanceof Error ? err : new Error('MP4の解析中にエラーが発生しました。'));
      }
    }
  });
}

/**
 * Decodes demuxed MP4 audio samples using WebCodecs AudioDecoder into a Web Audio AudioBuffer.
 */
async function decodeViaWebCodecs(
  extracted: ExtractedMp4Audio,
  ctx: AudioContext
): Promise<AudioBuffer> {
  if (typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') {
    throw new Error('WebCodecs AudioDecoder is unavailable');
  }

  const config: AudioDecoderConfig = {
    codec: extracted.codec,
    sampleRate: extracted.sampleRate,
    numberOfChannels: extracted.channelCount,
    ...(extracted.description ? { description: extracted.description } : {}),
  };

  const support = await AudioDecoder.isConfigSupported(config);
  if (!support.supported) {
    throw new Error(`Unsupported AudioDecoder codec: ${extracted.codec}`);
  }

  const decodedChunks: Float32Array[][] = [];
  let totalFrames = 0;
  let outSampleRate = extracted.sampleRate;
  let outChannels = extracted.channelCount;
  let decodeError: Error | null = null;

  const decoder = new AudioDecoder({
    output: (audioData: AudioData) => {
      try {
        outSampleRate = audioData.sampleRate;
        outChannels = audioData.numberOfChannels;
        const frames = audioData.numberOfFrames;
        const planes: Float32Array[] = [];

        const isPlanar = audioData.format?.endsWith('-planar');
        if (isPlanar) {
          for (let ch = 0; ch < outChannels; ch++) {
            const plane = new Float32Array(frames);
            audioData.copyTo(plane, { planeIndex: ch, format: 'f32-planar' });
            planes.push(plane);
          }
        } else {
          const interleaved = new Float32Array(frames * outChannels);
          audioData.copyTo(interleaved, { planeIndex: 0, format: 'f32' });
          for (let ch = 0; ch < outChannels; ch++) {
            const plane = new Float32Array(frames);
            for (let i = 0; i < frames; i++) {
              plane[i] = interleaved[i * outChannels + ch];
            }
            planes.push(plane);
          }
        }

        decodedChunks.push(planes);
        totalFrames += frames;
      } finally {
        audioData.close();
      }
    },
    error: (err: DOMException) => {
      decodeError = new Error(err.message || 'AudioDecoder error');
    },
  });

  decoder.configure(config);

  for (const sample of extracted.samples) {
    if (decodeError) break;
    if (!sample.data) continue;
    const timestampUs = Math.round((sample.cts / extracted.timescale) * 1_000_000);
    const durationUs = Math.round((sample.duration / extracted.timescale) * 1_000_000);
    const chunk = new EncodedAudioChunk({
      type: 'key',
      timestamp: timestampUs,
      duration: durationUs,
      data: sample.data,
    });
    decoder.decode(chunk);
  }

  await decoder.flush();
  decoder.close();

  if (decodeError) {
    throw decodeError;
  }
  if (totalFrames === 0) {
    throw new Error('音声データのデコード結果が空でした。');
  }

  const audioBuffer = ctx.createBuffer(outChannels, totalFrames, outSampleRate);
  let writeOffset = 0;
  for (const planes of decodedChunks) {
    const frames = planes[0].length;
    for (let ch = 0; ch < outChannels; ch++) {
      audioBuffer.getChannelData(ch).set(planes[ch], writeOffset);
    }
    writeOffset += frames;
  }

  return audioBuffer;
}

/**
 * Wraps raw AAC frames in 7-byte ADTS headers so AudioContext.decodeAudioData can decode them
 * even in browsers without WebCodecs.
 */
function buildAdtsStream(samples: Sample[], sampleRate: number, channelCount: number): ArrayBuffer {
  const srIndex = Math.max(0, AAC_SAMPLE_RATES.indexOf(sampleRate));
  const profile = 1; // AAC-LC (objectType 2 -> profile = 2 - 1 = 1)
  const channels = Math.max(1, Math.min(7, channelCount));

  let totalBytes = 0;
  for (const s of samples) {
    if (s.data) totalBytes += 7 + s.data.byteLength;
  }

  const out = new Uint8Array(totalBytes);
  let offset = 0;

  for (const s of samples) {
    if (!s.data) continue;
    const frameLength = 7 + s.data.byteLength;
    out[offset] = 0xff;
    out[offset + 1] = 0xf1; // MPEG-4, Layer 0, no CRC
    out[offset + 2] = ((profile & 0x03) << 6) | ((srIndex & 0x0f) << 2) | ((channels >> 2) & 0x01);
    out[offset + 3] = ((channels & 0x03) << 6) | ((frameLength >> 11) & 0x03);
    out[offset + 4] = (frameLength >> 3) & 0xff;
    out[offset + 5] = ((frameLength & 0x07) << 5) | 0x1f;
    out[offset + 6] = 0xfc;
    out.set(s.data, offset + 7);
    offset += frameLength;
  }

  return out.buffer;
}

/**
 * Concatenates raw MP3 frames extracted from an MP4 container for decodeAudioData.
 */
function buildRawStream(samples: Sample[]): ArrayBuffer {
  let totalBytes = 0;
  for (const s of samples) {
    if (s.data) totalBytes += s.data.byteLength;
  }
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const s of samples) {
    if (!s.data) continue;
    out.set(s.data, offset);
    offset += s.data.byteLength;
  }
  return out.buffer;
}

/**
 * Extracts and converts the audio track from an MP4 / MOV container into a Web Audio AudioBuffer.
 * Uses MP4Box demuxing + WebCodecs AudioDecoder, with ADTS / raw MP3 fallback to decodeAudioData.
 */
export async function extractAudioFromMp4(
  arrayBuffer: ArrayBuffer,
  ctx: AudioContext
): Promise<AudioBuffer> {
  const extracted = await demuxMp4Audio(arrayBuffer);

  // 1. Try WebCodecs AudioDecoder (supports AAC, MP3, Opus, FLAC, etc.)
  try {
    return await decodeViaWebCodecs(extracted, ctx);
  } catch {
    // Fall through to ADTS / raw stream decodeAudioData
  }

  // 2. Fallback: wrap AAC in ADTS or concatenate raw MP3 frames and decode via Web Audio API
  const lowerCodec = extracted.codec.toLowerCase();
  if (
    lowerCodec.includes('mp4a.40.34') ||
    lowerCodec === 'mp4a.6b' ||
    lowerCodec === 'mp4a.69' ||
    lowerCodec.includes('mp3')
  ) {
    const mp3Stream = buildRawStream(extracted.samples);
    return ctx.decodeAudioData(mp3Stream);
  }

  if (lowerCodec.startsWith('mp4a.40')) {
    const adtsStream = buildAdtsStream(
      extracted.samples,
      extracted.sampleRate,
      extracted.channelCount
    );
    return ctx.decodeAudioData(adtsStream);
  }

  throw new Error(`このMP4の音声コーデック（${extracted.codec}）はブラウザで変換できませんでした。`);
}
