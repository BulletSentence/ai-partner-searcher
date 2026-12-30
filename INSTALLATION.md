# DataWatch Installation Guide

Follow these steps to set up **DataWatch** on a fresh Linux machine (Fedora, Ubuntu, Debian and similar).

---

### 📦 Phase 1: System Dependencies

**Fedora**

```bash
sudo dnf install -y git cmake gcc-c++ pulseaudio-utils
```

**Ubuntu / Debian**

```bash
sudo apt-get update && sudo apt-get install -y git cmake build-essential pulseaudio-utils
```

`pulseaudio-utils` has the `parec` and `pactl` commands that record the meeting; it also works with PipeWire, the default on both systems. Install `ffmpeg` as well to save the recordings as `audio.m4a`; without it they stay as WAV. On Fedora, `ffmpeg-free`, from the standard repositories, is enough.

---

### 🟢 Phase 2: Node.js Version Constraint

> [!IMPORTANT]
> Use Node.js 20 LTS for the Electron toolchain used by this project.

We recommend using **NVM** (Node Version Manager) to switch versions:

```bash
# Install Node 20 LTS
nvm install 20

# Switch your active terminal to Node 20
nvm use 20
```

---

### 🦙 Phase 3: Local AI Model (Ollama)

Install the local Ollama LLM provider and download the lightweight fallback model:

```bash
# Install Ollama
curl -fsSL https://ollama.com/install.sh | sh

# Pull the lightweight fallback model
ollama run gemma2:2b
```

---

### 🎙️ Phase 4: Whisper.cpp STT

Compile the included streaming adapter against Whisper.cpp and download a model. The `turbo` model is the recommended default for Portuguese:

```bash
npm run whisper:build
npm run whisper:model
```

---

### 🔑 Phase 5: AI Provider Keys

API keys are no longer read from environment variables. Start the app, open **Configurações** in the top bar and paste an OpenAI (`sk-…`), Anthropic (`sk-ant-…`) or Google Gemini (`AIza…`) key. The app recognises the provider, checks the key, lists its models and stores it encrypted with the system keychain.

> [!NOTE]
> To answer without any cloud provider, enable **Ollama** in the same window after running `ollama pull gemma2:2b`.

---

### 🚀 Phase 6: Running the App

Install dependencies and start the hot-reloading development environment:

```bash
# Install node packages
npm install

# Start the dev build & launch the Electron application
npm run dev
```

---

### 📦 Phase 7: Installing It as an App

Build the packages on a machine with the same architecture as the one that will run them, after Phase 4: the Whisper adapter goes inside them.

```bash
# Fedora only: tools the packager needs
sudo dnf install -y rpm-build libxcrypt-compat
# Ubuntu / Debian only
sudo apt-get install -y rpm

npm run build:linux
```

Install the one for your system, from `dist/`:

```bash
sudo dnf install ./dist/datawatch-*.rpm      # Fedora
sudo apt-get install ./dist/datawatch_*.deb  # Ubuntu / Debian
```

The AppImage runs without installing and needs FUSE 2 (`fuse-libs` on Fedora, `libfuse2` or `libfuse2t64` on Ubuntu). Prefer the `.rpm` or `.deb`: on Wayland, the desktop only keeps shortcuts for installed apps.

> [!IMPORTANT]
> On Linux the DataWatch window **is visible** in screen sharing and screenshots. See the Linux section of the [README](README.md#linux) for this and for how shortcuts and screen permission work on Wayland.
