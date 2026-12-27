import '@xyflow/react/dist/base.css'
import './estilos.css'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

createRoot(document.getElementById('raiz')!).render(<App />)
