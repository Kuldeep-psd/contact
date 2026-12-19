import '@fontsource-variable/instrument-sans';
import './style.css';
import { film } from './asked';

// The same page is both the instrument and, out of sight, what its videos are filmed from.
(film ? import('./film') : import('./main')).catch((e) => {
  console.error(e);
  delete document.body.dataset.program;
  document.getElementById('hint')!.textContent = 'Contact could not start. Reload the page. If that does not help, it needs 3D graphics (WebGL) and web audio: try a current Chrome, Safari or Firefox.';
});
