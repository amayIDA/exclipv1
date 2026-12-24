import {test,expect} from '@playwright/test';
test('real SHARP scene loads and exported file decodes',async({page,request})=>{
 const jobs=await (await request.get('/api/jobs')).json();
 const j=jobs.find((j:any)=>j.name==='cup-validation.mp4'&&j.scene);
 test.skip(!j,'Run scripts.validate_sharp_api first');
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');await page.locator('.recent button').filter({hasText:'cup-validation.mp4'}).first().click();
 await expect(page.locator('canvas')).toBeVisible();await expect(page.getByText(/100,000 Gaussians/)).toBeVisible();
 await page.screenshot({path:'../../benchmarks/browser-sharp.png'});
 const response=await request.get(`/api/jobs/${j.id}/files/clip.exclip`);
 await page.locator('input[accept*=".exclip"]').setInputFiles({name:'real.exclip',mimeType:'application/zip',buffer:await response.body()});
 await expect(page.locator('canvas')).toBeVisible();await expect(page.getByText(/40,000 Gaussians/)).toBeVisible();
 await page.getByLabel('Seek',{exact:true}).fill('3');await expect(page.getByText('3.0 / 5.0s')).toBeVisible();
 await page.locator('input[accept*=".exclip"]').setInputFiles('../../data/sharp-validation/cup.ply');
 await expect(page.getByText(/3DGS PLY import:/)).toBeVisible();await expect(page.locator('canvas')).toBeVisible();
 expect(errors).toEqual([]);
});
