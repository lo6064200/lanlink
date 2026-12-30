import { createApp } from "vue/dist/vue.esm-bundler.js";
import App from "./App.vue";
import "./styles.css";
import "./ai.css";
import "./plugins.css";
import "./remote.css";
import "./v18.css";
import "./update.css";
import { boot } from "./store/index.js";

const app = createApp(App);
app.config.errorHandler = (err) => { console.error("[LANLink]", err); };
app.mount("#app");
boot();