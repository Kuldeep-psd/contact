import { make, type By, type Made } from './samples';

/** What the page asks for, and gets back. */
export interface Asked { id: number; name: Made; by: By; sr: number }

// Making a sample takes a moment, in which the page would stand still, so it is made here.
onmessage = ({ data: { id, name, by, sr } }: MessageEvent<Asked>) => {
  const sample = make(name, by, sr);
  (self as unknown as Worker).postMessage({ id, sample }, [sample.data.buffer]);
};
