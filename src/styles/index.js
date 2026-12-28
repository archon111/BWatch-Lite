import shell from "./shell.css";
import controls from "./controls.css";
import rooms from "./rooms.css";
import danmaku from "./danmaku.css";
import panels from "./panels.css";
import stage from "./stage.css";
import player from "./player.css";
import alerts from "./alerts.css";
import collapsed from "./collapsed.css";

//! src/styles/index.js · 顺序与原有样式层叠一致，构建时 CSS 直接内嵌为文本。
export const styles = [shell, controls, rooms, danmaku, panels, stage, player, alerts, collapsed].join("\n");
