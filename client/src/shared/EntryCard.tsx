import type { ReactNode } from "react";
import { Landscape } from "./art/Landscape";
import { Avatar } from "./Avatar";

interface EntryCardProps {
  id: string;
  // Shown under the portrait while the user types it.
  name: string;
  title: string;
  hint: string;
  onSubmit: () => void;
  children: ReactNode;
}

// The first screen of a server with a lobby: a picture on one side and a short form on the other.
export function EntryCard({ id, name, title, hint, onSubmit, children }: EntryCardProps) {
  return (
    <section className="lobby-login" aria-labelledby="entry-heading">
      <div className="scene entry-art">
        <Landscape />
        <div className="player">
          <Avatar name={name} />
          <span className="name-tag">
            <span>{name || "Вы"}</span>
          </span>
        </div>
      </div>
      <form
        id={id}
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <h1 id="entry-heading">{title}</h1>
        <p>{hint}</p>
        {children}
      </form>
    </section>
  );
}
