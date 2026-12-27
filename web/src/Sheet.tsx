import { useEffect, useRef, type ReactNode } from 'react';

interface Props {
  /** For the name of the sheet, which has to be the only one on the page. */
  id: string;
  title: string;
  /** Escape, or a tap beside the sheet. */
  onClose: () => void;
  children: ReactNode;
}

/** A question over the page: from the foot of a phone, in the middle of a wide screen. */
export function Sheet({ id, title, onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    heading.current!.focus(); // not the first button, which would look chosen
    return () => sheet.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="picker"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div className="picker__sheet">
        <h2 id={`${id}-title`} ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}
