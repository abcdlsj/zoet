import { suppressWebContextMenu } from "@zoet/plugin-sdk";
import { render } from "solid-js/web";
import { App } from "./App";
import "./styles/tokens.css";
import "./styles/app.css";

suppressWebContextMenu();

const root = document.getElementById("root");
if (root) {
  render(() => <App />, root);
}
