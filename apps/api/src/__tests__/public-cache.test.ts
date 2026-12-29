import { expect, it } from 'vitest';
import { publicContentKey } from '../middleware/cache';

it('only keys anonymous canonical details with an exact server version', () => {
  const version = 'content-v3-' + 'a'.repeat(20);
  const url = (path:string) => 'https://api.example.test/api/v1/'+path+'?version='+version;
  const request = new Request(url('vocab/1'));
  expect(publicContentKey(request,version)?.url).toBe(request.url);
  expect(publicContentKey(request)).toBeNull();
  expect(publicContentKey(request,version+'b')).toBeNull();
  for (const name of ['cookie','authorization','x-account-id','x-learning-track'])
    expect(publicContentKey(new Request(request.url,{headers:{[name]:'fixture'}}),version)).toBeNull();
  for (const path of ['content/version','learning/overview','reading/1','vocab/search','account/avatar','study/sessions'])
    expect(publicContentKey(new Request(url(path)),version)).toBeNull();
  expect(publicContentKey(new Request(request.url,{method:'HEAD'}),version)).toBeNull();
});
