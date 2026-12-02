const csv = require('csv-parser');
const { createReadStream } = require('node:fs');
const { mkdir, rename, rm, writeFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const input = process.argv[2] || path.join(__dirname, '2026', 'asistentes copy.csv');
const output = path.join(__dirname, '../server/data/participants.json');
const exportTimestamp = /^\d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d{2}(?::\d{2})?$/;

async function generateParticipantQrs() {
    const participants = Object.create(null);
    const participantIds = new Set();
    const parser = csv({ strict: true, mapHeaders: ({ header }) => header.trim().toLowerCase() });
    parser.on('headers', headers => {
        if (!headers.includes('link qr') || !headers.includes('needsyellow')) {
            parser.destroy(new Error('Expected Link QR and Needsyellow columns'));
        }
    });

    await pipeline(createReadStream(input), parser, async rows => {
        let recordNumber = 1;
        for await (const row of rows) {
            recordNumber += 1;
            const link = row['link qr'].trim();
            const needsYellow = row.needsyellow.trim();
            let url;
            try {
                url = new URL(link);
            } catch {
                throw new Error(`Invalid Link QR in CSV record ${recordNumber}`);
            }
            const id = url.pathname.split('/').pop();
            if (url.protocol !== 'https:' || !/^[A-Za-z0-9_-]{1,255}$/.test(id)) {
                throw new Error(`Expected an HTTPS Link QR ending in a participant ID in CSV record ${recordNumber}`);
            }
            if (participantIds.has(id)) {
                throw new Error(`Duplicate QR participant ID in CSV record ${recordNumber}`);
            }
            if (needsYellow !== '-' && !exportTimestamp.test(needsYellow)) {
                throw new Error(`Expected a dash or date/time in Needsyellow in CSV record ${recordNumber}`);
            }
            participantIds.add(id);
            participants[link] = needsYellow === '-' ? 'sign' : 'ok';
        }
    });
    if (participantIds.size === 0) throw new Error('No participant QRs found in the CSV');

    // Replace the roster in one step so /inicio can read it safely during updates.
    await mkdir(path.dirname(output), { recursive: true });
    const temporaryOutput = `${output}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporaryOutput, `${JSON.stringify(participants, null, 2)}\n`, { flag: 'wx' });
        await rename(temporaryOutput, output);
    } finally {
        await rm(temporaryOutput, { force: true });
    }
    console.log(`Wrote ${participantIds.size} participant QRs to ${path.relative(process.cwd(), output)}`);
}

generateParticipantQrs().catch(error => {
    console.error(`Could not generate participant QRs: ${error.message}`);
    process.exitCode = 1;
});
