'use client';

import { useState } from 'react';
import { Loader2, Upload, X } from 'lucide-react';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';

async function compressImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Veuillez choisir un fichier image.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(`Impossible de lire ${file.name}.`));
      image.src = url;
    });
    const scale = Math.min(1, 1200 / image.naturalWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Impossible de préparer l’image.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
    if (!blob || !['image/webp', 'image/jpeg'].includes(blob.type)) {
      const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (!jpeg) throw new Error('Impossible de compresser l’image.');
      return jpeg;
    }
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ImageUpload({ folder, urls, multiple = false, disabled, onUploadingChange, onAppend, onRemove }: {
  folder: 'products' | 'banners'; urls: string[]; multiple?: boolean; disabled: boolean;
  onUploadingChange: (uploading: boolean) => void; onAppend: (url: string) => void; onRemove: (index: number) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const upload = async (files: File[]) => {
    if (!files.length) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) { setError('Configuration Supabase manquante.'); return; }
    setError(''); setUploading(true); onUploadingChange(true);
    const failures: string[] = [];
    try {
      for (const file of files) {
        try {
          const blob = await compressImage(file);
          const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
          const random = crypto.randomUUID();
          const path = `${folder}/${Date.now()}-${random}.${ext}`;
          const { error } = await supabase.storage.from('store-images').upload(path, blob, { contentType: blob.type });
          if (error) throw error;
          const { data } = supabase.storage.from('store-images').getPublicUrl(path);
          onAppend(data.publicUrl);
        } catch (err) {
          failures.push(`${file.name} : ${err instanceof Error ? err.message : 'échec du téléversement'}`);
        }
      }
      if (failures.length) setError(failures.join(' · '));
    } finally {
      setUploading(false); onUploadingChange(false);
    }
  };
  return <div className="min-w-0">
    <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#161616] px-3 py-2 text-[10px] font-semibold text-[#D4AF37] ${disabled ? 'pointer-events-none opacity-50' : ''}`}>
      {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
      {uploading ? 'Téléversement…' : 'Importer depuis l’appareil'}
      <input type="file" accept="image/*" multiple={multiple} disabled={disabled} className="sr-only" onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void upload(files); }} />
    </label>
    {uploading && <span role="status" className="sr-only">Téléversement en cours</span>}
    {error && <p role="alert" className="mt-2 text-[10px] text-[#E88F80]">{error}</p>}
    {urls.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{urls.map((url, index) => <div key={`${url}-${index}`} className="relative">
      <img src={url} alt={`Aperçu ${index + 1}`} className="h-16 w-16 rounded-lg border border-[#2E2E2E] object-cover" />
      <button type="button" disabled={disabled} onClick={() => onRemove(index)} aria-label={`Retirer l’image ${index + 1}`} className="absolute -end-1 -top-1 rounded-full bg-[#D4AF37] p-0.5 text-[#0B0B0B] disabled:opacity-50"><X size={13}/></button>
    </div>)}</div>}
  </div>;
}
