import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { installFocusOnDemand } from './focusOnDemand'
import { installPageTooltips } from './pageTooltips'

installPageTooltips()
installFocusOnDemand()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
)
