// The space around the field: Faust's jpverb (after Julian Parker's design), with a low cut and a short pre-delay.
// Rebuild with `npm run dsp` after editing.
declare name "reverb";
import("stdfaust.lib");

t60 = hslider("t60", 4, 0.2, 30, 0.01) : si.smoo;
damp = hslider("damp", 0.25, 0, 0.9, 0.001) : si.smoo;

send = fi.highpass(1, 170) : de.delay(4096, int(ma.SR * 0.022));
process = par(i, 2, send) : re.jpverb(t60, damp, 1.6, 0.78, 0.12, 0.3, 0.85, 1, 0.6, 350, 4500);
