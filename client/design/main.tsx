import { createRoot } from "react-dom/client";
import { RoomDemo } from "./RoomDemo";
import { CommunityDemo } from "./CommunityDemo";
import "./theme.css";
import "./navigation.css";
import "./room.css";
import "./responsive.css";
import "./friends.css";

createRoot(document.getElementById("root")!).render(
  location.hash === "#communities" ? <CommunityDemo /> : <RoomDemo />,
);
