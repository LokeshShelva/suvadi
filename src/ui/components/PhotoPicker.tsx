import { useEffect, useRef, useState } from 'react';
import { IconCamera, IconClose, IconImage } from './Icons';

interface PhotoPickerProps {
  photos: Blob[];
  onChange: (photos: Blob[]) => void;
}

/**
 * Picks raw uncompressed photos from camera or gallery (never resizes or re-encodes).
 */
export function PhotoPicker({ photos, onChange }: PhotoPickerProps) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<string[]>([]);

  useEffect(() => {
    const urls = photos.map((blob) => URL.createObjectURL(blob));
    setPreviews(urls);
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [photos]);

  const addFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const next = [...photos, ...Array.from(fileList)];
    onChange(next);
  };

  const removeAt = (idx: number) => {
    onChange(photos.filter((_, i) => i !== idx));
  };

  return (
    <>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden-input"
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden-input"
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="row">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => cameraRef.current?.click()}
          aria-label="Take photo"
        >
          <IconCamera size={18} /> Camera
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => galleryRef.current?.click()}
          aria-label="Add photos from gallery"
        >
          <IconImage size={18} /> Photo
        </button>
      </div>

      {previews.length > 0 && (
        <div className="thumb-grid" aria-label="Attached photos">
          {previews.map((url, idx) => (
            <div key={url} className="thumb-wrap">
              <img src={url} alt={`Attached capture ${idx + 1}`} />
              <button
                type="button"
                className="thumb-remove"
                onClick={() => removeAt(idx)}
                aria-label={`Remove photo ${idx + 1}`}
              >
                <IconClose size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
