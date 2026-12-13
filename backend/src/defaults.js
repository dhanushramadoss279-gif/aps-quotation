'use strict';
const fs = require('fs');
const path = require('path');
const dataUrl = (file, mime) => 'data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64');

// Verified details from the user's brief / supplied quotations. Nothing here is invented.
module.exports = {
  MATERIALS: ['MS Pipe', 'MS Plate', 'Stainless Steel 304', 'Stainless Steel 316', 'GI Sheet', 'Aluminium Sheet', 'Bright Rod', 'Checker Plate', 'Glass', 'Brass'],
  company: () => ({
    name: 'APS Fabrication', tagline: 'Artisans of Precision Steel', established: '2011',
    address: 'No.24, 2nd Cross, Hanumanthappa Layout, Jyothi Nagar, Nayandahalli, Mysore Road, Bengaluru, Karnataka-560039.',
    phone: '', email: 'anandhaps@gmail.com',
    contactLine: 'Contact no. Office : 9019595821, 7204139244 , Mobile: 6360400354',
    logo: dataUrl(path.join(__dirname, '..', 'assets', 'aps-logo.png'), 'image/png'), signature: dataUrl(path.join(__dirname, '..', 'assets', 'signature.png'), 'image/png'), showSignature: true,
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
