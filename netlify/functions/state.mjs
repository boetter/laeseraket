import { getStore } from '@netlify/blobs';
import { handleState } from '../lib/handlers.mjs';

export default request => handleState(request, { getStore });
