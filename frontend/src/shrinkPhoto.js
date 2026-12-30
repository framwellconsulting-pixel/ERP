// Makes a photo smaller before it is uploaded. Only the copy that is sent is smaller; the file on the device is never touched.
// Whenever there is doubt the original is sent: anything that is not a photo, a small photo, or a copy that is not right.
const PHOTOS = ['image/jpeg', 'image/png', 'image/webp'];
const SMALL_BYTES = 600 * 1024; // not worth it below this
const LONGEST_SIDE = 2560; // px. An A4 sheet that fills the photo keeps over 200 dots per inch, enough for small print
const QUALITY = 0.86;
const WORTH_IT = 0.8; // the copy must be at least a fifth smaller

/** Returns the smaller copy, or null when the original should be sent. */
export async function shrinkPhoto(file) {
  if (!PHOTOS.includes(file.type) || file.size <= SMALL_BYTES) return null;
  let photo;
  let copy;
  try {
    photo = await createImageBitmap(file, { imageOrientation: 'from-image' }); // a phone photo stays upright
    const scale = Math.min(1, LONGEST_SIDE / Math.max(photo.width, photo.height));
    const width = Math.round(photo.width * scale);
    const height = Math.round(photo.height * scale);
    const blob = await new Promise((resolve) => { draw(photo, width, height).toBlob(resolve, 'image/jpeg', QUALITY); });
    if (blob?.type !== 'image/jpeg' || blob.size > file.size * WORTH_IT) return null;
    copy = await createImageBitmap(blob); // open the finished file again, as a viewer would
    if (copy.width !== width || copy.height !== height || !looksTheSame(photo, copy)) return null;
    return new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch (_) {
    return null; // the browser cannot read it, or has too little memory
  } finally {
    photo?.close();
    copy?.close();
  }
}

function draw(image, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d', { willReadFrequently: width <= 64 });
  pen.fillStyle = '#fff'; // JPEG has no see-through parts
  pen.fillRect(0, 0, width, height);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(image, 0, 0, width, height);
  return canvas;
}

// Catches a blank or half-drawn copy: some phones make one when they run out of memory. Compares a coarse grid of both.
function looksTheSame(a, b) {
  const [one, two] = [a, b].map((image) => draw(image, 64, 64).getContext('2d').getImageData(0, 0, 64, 64).data);
  for (let row = 0; row < 8; row += 1) {
    const from = row * one.length / 8;
    let off = 0;
    for (let i = from; i < from + one.length / 8; i += 1) off += Math.abs(one[i] - two[i]);
    if (off / (one.length / 8) > 8) return false; // out of 255
  }
  return true;
}
