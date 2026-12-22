import type { ReactNode } from "react";
import { X } from "lucide-react";

interface DialogHeadingProps {
  // Referenced by aria-labelledby of the dialog.
  id: string;
  title: string;
  image?: ReactNode;
  onClose: () => void;
}

export function DialogHeading({ id, title, image, onClose }: DialogHeadingProps) {
  return (
    <div className="dialog-heading">
      {image}
      <h2 id={id}>{title}</h2>
      <button type="button" className="close" aria-label="Закрыть" onClick={onClose}>
        <X size={20} />
      </button>
    </div>
  );
}
