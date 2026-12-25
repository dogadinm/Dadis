import { useRef } from "react";
import { AudioLines, House, MessageSquare, Plus, Trash2, Volume2 } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import { GroupDialog, type GroupDialogHandle } from "./GroupDialog";
import type { Call, Group, Profile } from "./Lobby";

interface GroupSidebarProps {
  name: string;
  groups: readonly Group[];
  calls: readonly Call[];
  online: readonly Profile[];
  active?: string;
  // The group whose chat is open.
  chat?: string;
  offline: boolean;
  switching: boolean;
  onSelect: (group: Group) => void;
  onChat: (group: Group) => void;
  onHome: () => void;
  onCreate: (name: string) => void;
  onDelete: (id: string) => void;
}

function People({ label, people }: { label: string; people: readonly Profile[] }) {
  if (people.length === 0) return null;
  return (
    <ul className="group-people" aria-label={label}>
      {people.map(({ id, name }) => (
        <li key={id} title={name}>
          <Avatar name={name} />
          <span>{name}</span>
        </li>
      ))}
    </ul>
  );
}

export function GroupSidebar({
  name,
  groups,
  calls,
  online,
  active,
  chat,
  offline,
  switching,
  onSelect,
  onChat,
  onHome,
  onCreate,
  onDelete,
}: GroupSidebarProps) {
  const dialog = useRef<GroupDialogHandle>(null);
  const talking = new Set(calls.flatMap((call) => call.people.map((person) => person.id)));
  return (
    <aside className="group-sidebar" aria-label="Голосовые группы">
      <button
        className="group-link lobby-home"
        aria-current={!active && !chat ? "page" : undefined}
        onClick={onHome}
      >
        <House size={18} />
        Лобби
      </button>
      <People label="В лобби" people={online.filter((person) => !talking.has(person.id))} />
      <div className="group-heading">
        <h2>Группы</h2>
        <button
          id="new-group"
          aria-label="Создать группу"
          title="Создать группу"
          disabled={offline}
          onClick={() => dialog.current?.show()}
        >
          <Plus size={18} />
        </button>
      </div>
      <ul className="group-list">
        {groups.length === 0 && <li className="no-groups">Пока нет групп</li>}
        {groups.map((group) => {
          const current = active === group.id;
          const call = calls.find((call) => call.group === group.id);
          return (
            <li key={group.id} className={current ? "group-row selected" : "group-row"}>
              <button
                className="group-link"
                title={group.name}
                disabled={offline || switching}
                aria-current={current ? "page" : undefined}
                onClick={() => onSelect(group)}
              >
                {current ? <AudioLines size={17} /> : <Volume2 size={17} />}
                <span>{group.name}</span>
              </button>
              <button
                className="open-chat"
                title="Чат группы"
                aria-label={`Чат группы «${group.name}»`}
                aria-pressed={chat === group.id}
                onClick={() => onChat(group)}
              >
                <MessageSquare size={16} />
              </button>
              <button
                className="remove-group"
                disabled={offline}
                title="Удалить группу"
                aria-label={`Удалить группу «${group.name}»`}
                onClick={() => dialog.current?.show(group)}
              >
                <Trash2 size={15} />
              </button>
              <People label={`В звонке «${group.name}»`} people={call?.people ?? []} />
            </li>
          );
        })}
      </ul>
      <div className="lobby-identity">
        <Avatar name={name} />
        <div>
          <strong title={name}>{name}</strong>
          <span>{offline ? "Нет связи" : "В сети"}</span>
        </div>
      </div>
      <GroupDialog
        ref={dialog}
        groups={groups}
        offline={offline}
        onCreate={onCreate}
        onDelete={onDelete}
      />
    </aside>
  );
}
