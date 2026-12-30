import { Menu, Tray, nativeImage } from 'electron'
import lines from '../../resources/tray.png?asset'
import linesLarge from '../../resources/tray-large.png?asset'
import appIcon from '../../resources/icon.png?asset'

let tray = null

function trayImage() {
  if (process.platform !== 'darwin') {
    return nativeImage.createFromPath(appIcon).resize({ width: 16, height: 16 })
  }
  const image = nativeImage.createFromPath(lines)
  image.addRepresentation({
    scaleFactor: 2,
    buffer: nativeImage.createFromPath(linesLarge).toPNG()
  })
  // The system paints it black or white to match the menu bar.
  image.setTemplateImage(true)
  return image
}

/** The icon in the menu bar: with no Dock icon, it is how the window is always found again. */
export function createMenuBarIcon({ isWindowVisible, onToggle, onQuit }) {
  tray = new Tray(trayImage())
  tray.setToolTip('DataWatch')
  const openMenu = () =>
    tray.popUpContextMenu(
      Menu.buildFromTemplate([
        {
          label: isWindowVisible() ? 'Ocultar o DataWatch' : 'Mostrar o DataWatch',
          click: onToggle
        },
        { type: 'separator' },
        { label: 'Sair', click: onQuit }
      ])
    )
  tray.on('click', openMenu)
  tray.on('right-click', openMenu)
}
