// Small models that run on this machine, on a computer or a phone. They cost no AI requests, and nothing is sent anywhere.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type * as Ort from 'onnxruntime-web';
import { ROOT } from '../config.ts';

type Name = 'yunet' | 'yamnet';
let runner: Promise<typeof Ort> | null = null;
const sessions = new Map<Name, Promise<Ort.InferenceSession>>();

/** One input, named outputs. */
export async function infer(name: Name, data: Float32Array, dims: number[]): Promise<Record<string, Float32Array>> {
  // The WebAssembly build: the same file works on Windows, Linux and Android.
  runner ??= import('onnxruntime-web').then((ort) => ((ort.env.wasm.numThreads = 1), ort));
  const ort = await runner;
  if (!sessions.has(name)) {
    const load = readFile(join(ROOT, 'models', `${name}.onnx`)).then((file) => ort.InferenceSession.create(file, { executionProviders: ['wasm'] }));
    sessions.set(name, load);
    load.catch(() => sessions.delete(name));
  }
  const model = await sessions.get(name)!;
  const input = new ort.Tensor('float32', data, dims);
  const out = await model.run({ [model.inputNames[0]]: input });
  // The model runs on the server's own thread. Between two looks, whoever is using the studio gets their turn.
  await new Promise((ok) => setImmediate(ok));
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.data as Float32Array]));
}
