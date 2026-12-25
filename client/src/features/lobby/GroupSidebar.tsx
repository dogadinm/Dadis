import { useRef, useState } from "react";
import { AudioLines, Ellipsis, House, MessageSquare, Plus, Trash2, Volume2 } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import { GroupDialog, type GroupDialogHandle } from "./GroupDialog";
import type { Call, Group, Profile } from "./Lobby";

interface GroupSidebarProps {
  groups: readonly Group[];
  calls: readonly Call[];
  // Those who are not in a call.
  people: readonly Profile[];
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
  groups,
  calls,
  people,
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
  // The group whose menu is open.
  const [menu, setMenu] = useState<string>();
  return (
    <aside className="group-sidebar" aria-label="Лобби и группы">
      <div className="brand">
        <img src="/dadis.svg" alt="" />
        Dadis
      </div>
      <button
        className="group-link lobby-home"
        aria-current={active ? undefined : "page"}
        onClick={onHome}
      >
        <House size={18} />
        Лобби
      </button>
      <People label="В лобби" people={people} />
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
          const open = menu === group.id;
          return (
            <li
              key={group.id}
              className={current ? "group-row selected" : "group-row"}
              onBlur={({ currentTarget, relatedTarget }) => {
                if (open && !currentTarget.contains(relatedTarget)) setMenu(undefined);
              }}
              onKeyDown={({ key }) => {
                if (key === "Escape") setMenu(undefined);
              }}
            >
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
                className="open-menu"
                title="Действия с группой"
                aria-label={`Действия с группой «${group.name}»`}
                aria-expanded={open}
                onClick={() => setMenu(open ? undefined : group.id)}
              >
                <Ellipsis size={17} />
              </button>
              {open && (
                <div className="group-menu">
                  <button
                    className="remove-group"
                    disabled={offline}
                    onClick={() => {
                      setMenu(undefined);
                      dialog.current?.show(group);
                    }}
                  >
                    <Trash2 size={16} />
                    Удалить группу
                  </button>
                </div>
              )}
              <People label={`В звонке «${group.name}»`} people={call?.people ?? []} />
            </li>
          );
        })}
      </ul>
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
