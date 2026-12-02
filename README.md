# QR Reader Project

## Completed Tasks ✅

### Security & Authentication
- Added security measures for frequently scanned QRs in the backend
- Implemented hash functionality
- Added device tracking
- Cloud deployment completed
- PM2 process manager implemented
- Domain configuration completed

### User Experience & Interface
- Increased message size
- Improved offline functionality
- Added header and color coding based on entry/exit
- Implemented installation app and home screen
- Enhanced login error handling (redirects to /login on failure)

### Database & Logging
- Implemented database logging
- Added merge strategy for local and server databases
- Fixed logger payload size issues

### QR Functionality
- Generated 100 test QRs
- Implemented QR sleep mode with proper scanner handling
- Added signature requirement for first-time users
- Added dual buttons for signature and confirmation

### Infrastructure
- Cloud deployment completed
- PM2 process manager implemented
- Domain configuration completed

## Maintenance Instructions

### Instance Management
1. Restart the instance
2. Update IP in Route53
3. Renew IP in SSH config and FileZilla
4. Renew certificates: `certbot --nginx`

### Configuration Updates
1. Modify `jwt.js` to update user and password
2. From the project directory, run `node stuff/generate-participant-qrs.js` to generate the scanner roster from `stuff/2026/asistentes copy.csv`. Pass a CSV path as the first argument to use a newer export.
   - The export needs `Link QR` and `Needsyellow` columns. A dash requires a signature on first entry, and a date/time allows normal entry.
   - Include the generated `server/data/participants.json` when deploying. The roster is ignored by Git and loaded when the signed-in scanner page opens or refreshes.
