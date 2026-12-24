import {defineConfig} from 'vite';
export default defineConfig({server:{proxy:{'/api':'http://127.0.0.1:8000','/splat/mountain-meadow-mosca':'http://127.0.0.1:8004','/splat/mountain-meadow-wfm':'http://127.0.0.1:8005','/splat':'http://127.0.0.1:8001'}}});

