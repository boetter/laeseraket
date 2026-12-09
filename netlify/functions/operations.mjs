import { getStore } from '@netlify/blobs';
import { handleOperations } from '../lib/handlers.mjs';

export default request => handleOperations(request, { getStore });
