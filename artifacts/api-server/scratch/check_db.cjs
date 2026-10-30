require("dotenv").config();
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

const serviceAccount = require("./serviceAccountKey.json");

initializeApp({
  credential: cert(serviceAccount)
});

const db = getFirestore();

async function check() {
  const snap = await db.collection("subjects").get();
  console.log("Subjects count:", snap.size);
  snap.forEach(doc => {
    const data = doc.data();
    console.log(data.id, data.name, data.standardId, data.boardId, typeof data.standardId);
  });
}

check().catch(console.error);
