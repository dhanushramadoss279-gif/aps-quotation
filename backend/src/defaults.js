'use strict';
const fs = require('fs');
const path = require('path');
const dataUrl = (file, mime) => 'data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64');

// Verified details from the user's brief / supplied quotations. Nothing here is invented.
module.exports = {
  // Starter material list. Units follow how APS prices them in the supplied quotations (JA520, VA091, VA096);
  // '' = no default unit (the item keeps whatever unit is already chosen).
  MATERIALS: [
    { name: 'GI Sheet', unit: 'rft' },                // JA520 gutter, 1.2mm GI sheet: 475 rft
    { name: 'Aluminium Sheet', unit: 'rft' },         // JA520 roof gutter, 1.2mm aluminium: 500 rft
    { name: 'SS 304 Sheet', unit: 'rft' },            // JA520 note, 1.2mm 304 SS sheet: 475 rft
    { name: 'Metal Sheet', unit: 'sq ft' },           // VA091 amphitheatre: 4359 sq ft (405 sqmt)
    { name: 'Vertical Sheet', unit: 'sq ft' },        // VA091 amphitheatre: 301 sq ft (28 sqmt)
    { name: 'MS Pipe', unit: 'kgs' },                 // VA096 toilet frame: 475 kgs
    { name: 'MS Plate', unit: 'kgs' },                // VA096 toilet frame
    { name: 'MS Bright Rod', unit: 'rft' },           // JA520 railing
    { name: 'MS Bright Flat', unit: 'rft' },          // JA520 railing
    { name: 'MS Square Rod', unit: 'rft' },           // JA520 rear entry / staircase
    { name: 'Checker Plate', unit: 'Nos' },           // VA096: 4 Nos
    { name: 'Transport charges', unit: 'Ls' },        // JA520: lump sum
    { name: 'Stainless Steel 304', unit: '' }, { name: 'Stainless Steel 316', unit: '' }, { name: 'Glass', unit: '' }, { name: 'Brass', unit: '' },
  ],
  company: () => ({
    name: 'APS Fabrication', tagline: 'Artisans of Precision Steel', established: '2011',
    address: 'No.24, 2nd Cross, Hanumanthappa Layout, Jyothi Nagar, Nayandahalli, Mysore Road, Bengaluru, Karnataka-560039.',
    phone: '', email: 'anandhaps@gmail.com',
    contactLine: 'Contact no. Office : 9019595821, 7204139244 , Mobile: 6360400354',
    logo: dataUrl(path.join(__dirname, '..', 'assets', 'aps-logo.png'), 'image/png'), signature: dataUrl(path.join(__dirname, '..', 'assets', 'signature.png'), 'image/png'), showSignature: true,
    gstNo: '29ANDPA0238J1ZA', // printed as "GST NO : ..." in the PDF header (first page)
    bankName: 'State Bank of India', accountNo: '32806512905', ifsc: 'SBIN0004932', branch: 'RPC Layout',
  }),
  notes: [
    '50% advance', '30% payment', '• Coating materials (before went to coating process)', '• Materials reach to site and start with the work need to release',
    'Final payment made "upon completion," of work', '18%GST extra', 'SAC/HSN Code: 00440410',
    'Civil, Water, Electrical Supply, Scaffolding this all should provide from the customer if its needed',
  ].join('\n'),
  specification: 'As per our discussion, we use the above materials to do this work.',
  gstPercent: '0',
};
