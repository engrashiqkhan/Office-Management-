Office Management — Google Drive Synced Workspace
Developed by Engr Ashiq Khan

Folder Structure:
  01_Projects/               - Project & Site documents (PPA, MoU, submissions)
  02_Court_Cases/            - Scanned Orders, RG, Petitions, Exhibits, Certified Copies
  03_Companies/              - Limited & Proprietorship compliance documents
  04_Generated_Reports/      - Auto-generated PDF and Word (.docx) reports
  05_Daily_WhatsApp_Reports/ - Archived Day Close text & image reports
  06_DB_Snapshots/           - Clean atomic SQLite (.sqlite) & JSON snapshots
  07_Instant_Work/           - Attachments for ad-hoc/instant tasks

NOTE: Active SQLite writes run on local app data and export clean atomic snapshots
to 06_DB_Snapshots/ so Google Drive sync never locks or corrupts live database files.