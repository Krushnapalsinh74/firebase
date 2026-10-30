import * as admin from 'firebase-admin';
import * as fs from 'fs';

const serviceAccount = JSON.parse(fs.readFileSync('./serviceAccountKey.json', 'utf8'));

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}

const firestore = admin.firestore();

async function check() {
  const snap = await firestore.collection("subjects").get();
  console.log("Subjects count:", snap.size);
  snap.forEach(doc => {
    const data = doc.data();
    console.log(data.id, data.name, 'standardId:', data.standardId, 'type:', typeof data.standardId);
  });
}

check().catch(console.error);
