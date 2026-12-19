import '@fontsource-variable/instrument-sans';
import './style.css';
import { film } from './asked';

// The same page is both the instrument and, out of sight, what its videos are filmed from.
void (film ? import('./film') : import('./main'));
