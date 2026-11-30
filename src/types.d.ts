/**
 * tesseract.js ships an ES-module build without its own declaration; it is the
 * same API as the package's main entry, so it borrows those types.
 */
declare module 'tesseract.js/dist/tesseract.esm.min.js' {
  import Tesseract = require('tesseract.js');
  export default Tesseract;
}
