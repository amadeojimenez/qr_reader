const debug = require('debug')('&:MAIN: handlers')
const { readFile } = require('node:fs/promises');
const path = require('path');




const getReader = async (req, res) => {
  try {
    const [html, participants] = await Promise.all([
      readFile(path.join(__dirname, '../../../client/inicio/inicio.html'), 'utf8'),
      readFile(path.join(__dirname, '../../data/participants.json'), 'utf8'),
    ]);
    const safeJson = JSON.stringify(JSON.parse(participants)).replace(/</g, '\\u003c');
    res.set('Cache-Control', 'private, no-store');
    res.send(html.replace('__PARTICIPANT_QRS__', () => safeJson));
  } catch (err) {
    debug('Could not load the scanner roster:', err);
    res.status(503).send('La lista de códigos QR no está disponible.');
  }
};

const getLogin = async (req, res, next) => {
  try {
    const file = 'login.html';
    res.sendFile(file, { root: path.resolve('../client/inicio') }, function (err) {
      if (err) {
        console.log(err);
      }
    });
  } catch (err) {
    console.log(err, 'error');
  }
}

module.exports = {
  getReader,
  getLogin,
}
