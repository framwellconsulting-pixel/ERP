// Choosing a file to upload: a big photo is made smaller, and the user sees what will be sent.
import { useEffect, useRef, useState } from 'react';
import { shrinkPhoto } from './shrinkPhoto.js';

const sizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** const up = useUpload();  onChange={up.choose} on the file input, <UploadNote up={up} /> below it, and send up.file unless up.busy. */
export function useUpload() {
  const [state, setState] = useState({ original: null, small: null, busy: false });
  const [keep, setKeep] = useState(false);
  const chosen = useRef(null);
  const choose = async (e) => {
    const original = e.target.files[0] || null;
    chosen.current = original;
    setKeep(false);
    setState({ original, small: null, busy: Boolean(original?.type.startsWith('image/')) });
    if (!original?.type.startsWith('image/')) return;
    const small = await shrinkPhoto(original);
    if (chosen.current === original) setState({ original, small, busy: false }); // not if another file was chosen meanwhile
  };
  return { ...state, keep, setKeep, choose, file: keep ? state.original : state.small || state.original };
}

export function UploadNote({ up: { original, small, busy, keep, setKeep, file } }) {
  const [address, setAddress] = useState(null);
  const isPhoto = Boolean(file?.type.startsWith('image/'));
  useEffect(() => {
    if (busy || !isPhoto) { setAddress(null); return undefined; }
    const made = URL.createObjectURL(file);
    setAddress(made);
    return () => URL.revokeObjectURL(made);
  }, [file, busy, isPhoto]);
  if (!isPhoto) return null;
  if (busy) return <div className="field-hint" role="status">Preparing the photo…</div>;
  return (
    <div className="upload-note">
      {address && <a href={address} target="_blank" rel="noreferrer" title="Open the photo as it will be saved"><img src={address} alt="The photo as it will be saved" /></a>}
      <div>
        {small
          ? <><div id="upload-size">{sizeText(original.size)} → <strong>{sizeText(small.size)}</strong></div><label><input type="checkbox" id="upload-keep" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep original ({sizeText(original.size)})</label></>
          : <div id="upload-size">{sizeText(original.size)}, sent as it is</div>}
        <div className="field-hint">Click the photo to check that everything can be read.</div>
      </div>
    </div>
  );
}
