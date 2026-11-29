/* AI TrialRoom — on-device gender check of the customer photo (face-api, MIT licence).
   Runs fully on the phone; the photo is never uploaded for this check. */
'use strict';
const GENDER = (() => {
  let ready = null;
  function load() {
    if (ready) return ready;
    ready = (async () => {
      if (typeof faceapi === 'undefined') return false;
      try {
        // Use the graphics chip when the phone allows it, otherwise the normal processor (always works, a bit slower)
        const tf = faceapi.tf;
        let ok = false;
        try { ok = await tf.setBackend('webgl'); if (ok) { await tf.ready(); tf.tidy(() => tf.add(tf.scalar(1), tf.scalar(1)).dataSync()); } } catch (e) { ok = false; }
        if (!ok) { await tf.setBackend('cpu'); await tf.ready(); }
        GENDER.backend = tf.getBackend();
        await faceapi.nets.tinyFaceDetector.loadFromUri('fa');
        await faceapi.nets.ageGenderNet.loadFromUri('fa');
        return true;
      } catch (e) { console.warn('face model not loaded', e && e.message); ready = null; return false; }
    })();
    return ready;
  }
  function scaled(img, max) {
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c;
  }
  async function detect(c, size) {
    return faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: size, scoreThreshold: 0.4 })).withAgeAndGender();
  }
  // Returns {face:false} | {face:true, gender:'male'|'female', p, faces} | {skipped:true} | {error:true}
  async function check(img) {
    if (GENDER.disabled) return { skipped: true };
    if (!await load()) return { error: true };
    try {
      let c = scaled(img, 800), d = await detect(c, 416);
      if (!d.length) { c = scaled(img, 1400); d = await detect(c, 608); }          // small faces in full-length photos
      if (!d.length) {                                                             // try the top half (head area), enlarged
        const top = document.createElement('canvas'), h = Math.round(img.height * 0.5);
        const s = Math.min(1, 1200 / Math.max(img.width, h)); top.width = Math.round(img.width * s); top.height = Math.round(h * s);
        top.getContext('2d').drawImage(img, 0, 0, img.width, h, 0, 0, top.width, top.height); d = await detect(top, 608);
      }
      if (!d.length) return { face: false };
      const area = x => x.detection.box.width * x.detection.box.height;
      const main = d.slice().sort((a, b) => area(b) - area(a))[0];
      return { face: true, gender: main.gender, p: main.genderProbability, faces: d.length };
    } catch (e) {
      console.warn('gender check failed', e && e.message);
      if (faceapi.tf.getBackend() !== 'cpu' && !img.__retried) { img.__retried = true; await faceapi.tf.setBackend('cpu'); await faceapi.tf.ready(); GENDER.backend = 'cpu'; return check(img); }
      return { error: true };
    }
  }
  // 68-point face landmarks for placing jewellery. Returns points in the image's own pixels, or null.
  let lmReady = null;
  async function landmarks(img) {
    if (GENDER.disabled) return null;
    if (!await load()) return null;
    if (!lmReady) lmReady = faceapi.nets.faceLandmark68Net.loadFromUri('fa').then(() => true, e => { lmReady = null; console.warn('landmark model', e && e.message); return false; });
    if (!await lmReady) return null;
    const run = async (c, size, sx, sy, oy) => {
      const r = await faceapi.detectSingleFace(c, new faceapi.TinyFaceDetectorOptions({ inputSize: size, scoreThreshold: 0.4 })).withFaceLandmarks();
      if (!r) return null;
      return r.landmarks.positions.map(p => [p.x / sx, p.y / sy + oy]);
    };
    try {
      let c = scaled(img, 800), pts = await run(c, 416, c.width / img.width, c.height / img.height, 0);
      if (!pts) { c = scaled(img, 1400); pts = await run(c, 608, c.width / img.width, c.height / img.height, 0); }
      if (!pts) {
        const h = Math.round(img.height * 0.5), s = Math.min(1, 1200 / Math.max(img.width, h)), top = document.createElement('canvas');
        top.width = Math.round(img.width * s); top.height = Math.round(h * s);
        top.getContext('2d').drawImage(img, 0, 0, img.width, h, 0, 0, top.width, top.height);
        pts = await run(top, 608, s, s, 0);
      }
      if (!pts) return null;
      const avg = a => [a.reduce((t, i) => t + pts[i][0], 0) / a.length, a.reduce((t, i) => t + pts[i][1], 0) / a.length];
      const jl = pts[1], jr = pts[15], faceW = Math.hypot(jr[0] - jl[0], jr[1] - jl[1]);
      const out = 0.06 * faceW;
      return { earL: [pts[2][0] - out, pts[2][1]], earR: [pts[14][0] + out, pts[14][1]], chin: pts[8], brow: avg([19, 20, 21, 22, 23, 24]),
        nose: pts[35], faceW, points: pts };
    } catch (e) { console.warn('landmarks failed', e && e.message); return null; }
  }
  return { load, check, landmarks, disabled: false };
})();
