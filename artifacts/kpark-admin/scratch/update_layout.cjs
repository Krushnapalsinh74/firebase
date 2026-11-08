const fs = require('fs');
const file = 'C:/Users/AE/Mobile-Asset-Hub/artifacts/mobile/app/_layout.tsx';
let content = fs.readFileSync(file, 'utf8');

if (!content.includes('name="payment"')) {
  content = content.replace(
    '<Stack.Screen name="checkout" options={{ headerShown: false }} />',
    '<Stack.Screen name="checkout" options={{ headerShown: false }} />\n      <Stack.Screen name="payment" options={{ headerShown: false }} />'
  );
  fs.writeFileSync(file, content, 'utf8');
  console.log('payment screen added to _layout.tsx');
} else {
  console.log('payment screen already in _layout.tsx');
}

