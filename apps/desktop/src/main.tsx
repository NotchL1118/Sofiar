import "@sofia/panel/base.css"
import "./styles.css"
import { createRoot } from "react-dom/client"
import { App } from "./App"

document.documentElement.classList.toggle("is-mac", /Mac/.test(navigator.platform))
createRoot(document.getElementById("root")!).render(<App />)
