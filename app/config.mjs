import {readFileSync} from 'node:fs';

export const settings = JSON.parse(readFileSync(new URL('data/scoring.json',import.meta.url),'utf8'));
export const categories = ['Electronics','Bags','Keys','Books & stationery','Wallets & IDs','Accessories','Other'];
export const custody = {'with-me':'With the finder','security':'Security office','library':'Library desk','department':'Department office'};
export const env = process.env;
export const maxPhoto = 5*1024*1024;
export const maxAttempts = 3;
