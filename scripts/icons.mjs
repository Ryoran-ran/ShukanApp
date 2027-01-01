import sharp from 'sharp'
for (const n of [192, 512])
  await sharp('public/logo.svg')
    .resize(n, n)
    .png()
    .toFile('public/icon-' + n + '.png')
