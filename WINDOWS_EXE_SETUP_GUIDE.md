# Office Management — Windows `.exe` Setup & Automatic Backup/Recovery Guide

## 1. Sob Software Data + Sob Files Google Drive-e Auto Backup Hoy!
- **Apnar `D:\Official Data\Software or Database\Office Management\Management\` folder-ei SOB thake:**
  - `01_Projects\` → Project documents
  - `02_Court_Cases\` → Court orders, FIR, petitions, exhibits
  - `03_Companies\` → Company compliance documents
  - `04_Generated_Reports\` → PDF & Word reports
  - `05_Daily_WhatsApp_Reports\` → Day Close reports
  - `06_DB_Snapshots\office_management_latest.sqlite` → **Apnar puro software-er 100% database** (sob case, project, client, task, compliance, settings, **ebong Master Password**!) — proti-ti save-e ebong app bondho korar somoy auto update hoy!
  - `07_Instant_Work\` → Instant task attachments
- **Live open file keno `%APPDATA%` te thake?**
  - Google Drive live open `.sqlite-wal` file sync korle file lock hoye **database corrupt** hoye jete pare. Tai live write local-e safe thake, r clean copy sathe sathe `Management\06_DB_Snapshots\`-e Google Drive-e sync hoye jay!

---

## 2. Windows `.exe` Installer Banano (Ekbar Korlei Hobe)
1. Ei project folder Windows laptop-e download/copy korun (Node.js 22 LTS thakte hobe).
2. **`BUILD_WINDOWS_EXE.bat`** double-click korun.
3. Ready hobe **`release\OfficeManagement-Setup-1.0.0.exe`**.
4. Chrome/WhatsApp-er moto install korun — tarpor cholte ar Node.js lagbe na.

---

## 3. Windows Reinstall Ba Notun Laptop-e Data Recover (100% Automatic!)
1. Notun Windows / Laptop-e Google Drive Desktop login kore **`D:\Official Data\Software or Database\Office Management\Management\`** folder sync/download korun.
2. **`OfficeManagement-Setup.exe`** install kore open korun.
3. **Auto-Detect:** Ei default folder pawa gele **prothom open-ei sob case, project, client, document o purাতন Master Password 100% auto load hoye jabe!**
4. Jodi custom path-e thake, First-Run screen-ei **`Browse`** diye `Management` folder select kore **`Load All Data from Backup Folder`** click korun — sob fire ashbe!

---

## 4. Pore Update Asle Ki Korben? (Zero Data Loss)
- Notun `.exe` installer direct double-click kore install korun.
- App code update hobe — **`%APPDATA%\OfficeManagement\data\`** ebong **`D:\Official Data\Software or Database\Office Management\Management\`** duitai ekdom untouched thakbe.

---

## 5. Desktop `.exe`-te Free AI Chalu Kora (Ekbar Korlei Hobe)
1. **`SETUP_AI_KEY.bat`** double-click korun.
2. Browser-e Google AI Studio khulle apnar Gmail diye sign in kore **`Create API key`** → **`Copy`** korun.
3. Kalo window-te right-click kore **Paste** → **Enter** press korun.
4. App bondho kore abar open korun — AI OCR, Drafts o smart features chalu hoye jabe! (Key shudhu apnar computer-e `%APPDATA%\OfficeManagement\.env` file-e safe thake, `.exe` update korleo muche jabe na.)

