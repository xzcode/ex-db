import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import './toolbar.css'
import {installModalKeyboard} from './dialog-focus'

// Trusted platform hint from the sandboxed preload; browser tests use native by default.
document.documentElement.dataset.windowChrome=window.dbex?.windowChrome==='mac-native-controls'?'mac-native-controls':'native'
installModalKeyboard()
createApp(App).mount('#app')
