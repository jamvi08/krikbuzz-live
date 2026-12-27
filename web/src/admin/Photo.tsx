import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Face } from '../Face.tsx';
import { setPhoto } from './api.ts';
import { useAction } from './parts.tsx';

/** Every picture is a square of this many pixels: sharp on a phone, and small to send. */
const SIZE = 480;

interface Picked {
  url: string;
  image: HTMLImageElement;
}

/** What part of a picture is seen. `x` and `y` go from one end of it, 0, to the other, 1. */
export interface View {
  zoom: number;
  x: number;
  y: number;
}

/** Where a picture goes in a square: 1 is as small as it can be without leaving a gap. */
export function place(width: number, height: number, square: number, { zoom, x, y }: View) {
  const scale = (square / Math.min(width, height)) * zoom;
  const [w, h] = [width * scale, height * scale];
  return { x: (square - w) * x, y: (square - h) * y, w, h };
}

/** The smallest zoom, at which all of a picture is seen. */
export const whole = (width: number, height: number) => Math.min(width, height) / Math.max(width, height);

const between = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

interface Props {
  of: 'players' | 'teams';
  id: string;
  name: string;
  photo: string;
  onSaved: (photo: string) => void;
}

/** The picture of a player or a team, and another one in its place. */
export function Photo({ of, id, name, photo, onSaved }: Props) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const { busy, error, setError, run } = useAction();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => void (picked && URL.revokeObjectURL(picked.url)), [picked]);

  const read = async (file: File) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
      setError('');
      setPicked({ url, image });
    } catch {
      URL.revokeObjectURL(url);
      setError('This browser cannot read that picture. Use a JPEG or PNG.');
    }
  };
  const save = (jpeg: Blob | null) =>
    run(async () => {
      onSaved(await setPhoto(of, id, jpeg));
      setPicked(null);
    });

  return (
    <div className="photo">
      {picked ? (
        <Crop picked={picked} all={of === 'teams'} busy={busy} onDone={(jpeg) => void save(jpeg)} onCancel={() => setPicked(null)} />
      ) : (
        <>
          <Face big name={name} photo={photo} />
          <div className="row">
            <button className="btn" type="button" onClick={() => input.current!.click()}>
              {photo ? 'Change picture' : 'Add a picture'}
            </button>
            {photo && (
              <button className="btn" type="button" aria-disabled={busy} onClick={() => void save(null)}>
                Remove picture
              </button>
            )}
          </div>
          <p className="note">Everybody can see it. Only use a picture that is yours, or that you may use.</p>
        </>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label={`Picture of ${name}`}
        onChange={({ target }) => {
          const file = target.files?.[0];
          target.value = ''; // so that the same one can be picked again
          if (file) void read(file);
        }}
      />
      <p className="form__error" role="alert">
        {error}
      </p>
    </div>
  );
}

function Crop({ picked: { url, image }, all, busy, onDone, onCancel }: { picked: Picked; all: boolean; busy: boolean; onDone: (jpeg: Blob) => void; onCancel: () => void }) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const smallest = whole(width, height);
  // Of a logo all of it, of a person the upper part: that is where the face is.
  const [view, setView] = useState<View>({ zoom: all ? smallest : 1, x: 0.5, y: all || height <= width ? 0.5 : 0.15 });
  const box = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => box.current!.focus(), []);

  /** By a part of the square. */
  const move = (dx: number, dy: number) =>
    setView((now) => {
      const { w, h } = place(width, height, 1, now);
      const by = (at: number, delta: number, size: number) => (Math.abs(1 - size) < 0.001 ? at : between(at + delta / (1 - size), 0, 1));
      return { ...now, x: by(now.x, dx, w), y: by(now.y, dy, h) };
    });
  const drag = (event: PointerEvent) => {
    if (!from.current) return;
    const side = box.current!.clientWidth;
    move((event.clientX - from.current.x) / side, (event.clientY - from.current.y) / side);
    from.current = { x: event.clientX, y: event.clientY };
  };
  const keys = (event: KeyboardEvent) => {
    const step = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[event.key];
    if (!step) return;
    event.preventDefault();
    move(step[0]!, step[1]!);
  };
  const done = () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const pen = canvas.getContext('2d')!;
    pen.fillStyle = '#fff'; // behind a logo that can be seen through
    pen.fillRect(0, 0, SIZE, SIZE);
    pen.imageSmoothingQuality = 'high';
    const { x, y, w, h } = place(width, height, SIZE, view);
    pen.drawImage(image, x, y, w, h);
    canvas.toBlob((jpeg) => onDone(jpeg!), 'image/jpeg', 0.86);
  };
  const { w, h } = place(width, height, 100, view);

  return (
    <div className="crop">
      <div
        ref={box}
        className="crop__box"
        role="group"
        tabIndex={0}
        aria-label="Your picture. Drag it, or use the arrow keys, to choose what is seen."
        style={{ backgroundImage: `url("${url}")`, backgroundSize: `${w}% ${h}%`, backgroundPosition: `${view.x * 100}% ${view.y * 100}%` }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          from.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={drag}
        onPointerUp={() => (from.current = null)}
        onPointerCancel={() => (from.current = null)}
        onKeyDown={keys}
      />
      <p className="note">Drag the picture to where it looks best.</p>
      <label className="crop__zoom">
        Zoom
        <input type="range" min={smallest} max={4} step={0.01} value={view.zoom} onChange={({ target }) => setView((now) => ({ ...now, zoom: Number(target.value) }))} />
      </label>
      <div className="row">
        <button className="btn btn--primary" type="button" aria-disabled={busy} onClick={done}>
          {busy ? 'Saving' : 'Save picture'}
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
