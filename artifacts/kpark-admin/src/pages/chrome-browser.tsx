import React, { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ArrowLeft, ArrowRight, RotateCw, Home, Lock, ExternalLink } from 'lucide-react';

export default function ChromeBrowserPage() {
  const [inputUrl, setInputUrl] = useState('https://www.bing.com');
  const [currentUrl, setCurrentUrl] = useState('https://www.bing.com');
  const [key, setKey] = useState(0);

  const handleNavigate = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    let url = inputUrl.trim();
    if (!url) return;
    
    // Auto-prepend https if no protocol is specified
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      url = 'https://' + url;
    }
    
    setCurrentUrl(url);
    setInputUrl(url);
  };

  const handleRefresh = () => {
    setKey(prev => prev + 1);
  };

  const handleHome = () => {
    const homeUrl = 'https://www.bing.com';
    setCurrentUrl(homeUrl);
    setInputUrl(homeUrl);
  };

  return (
    <div className="flex flex-col w-full bg-background border rounded-xl shadow-sm overflow-hidden h-[calc(100vh-8rem)] min-h-[500px]">
      {/* Browser Chrome (URL bar area) */}
      <div className="flex items-center gap-3 p-2.5 bg-muted/50 border-b">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full text-muted-foreground hover:bg-muted" disabled>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full text-muted-foreground hover:bg-muted" disabled>
            <ArrowRight className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-muted" onClick={handleRefresh}>
            <RotateCw className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full hover:bg-muted" onClick={handleHome}>
            <Home className="h-4 w-4" />
          </Button>
        </div>

        <form onSubmit={handleNavigate} className="flex-1 flex items-center relative max-w-3xl">
          <div className="absolute left-3 text-muted-foreground z-10 flex items-center">
            <Lock className="h-3.5 w-3.5" />
          </div>
          <Input 
            value={inputUrl}
            onChange={(e) => setInputUrl(e.target.value)}
            className="w-full pl-9 pr-10 h-9 bg-background rounded-full focus-visible:ring-1 focus-visible:ring-primary/30 border-muted-foreground/20"
            placeholder="Search or type a URL"
          />
          <div className="absolute right-1 z-10">
            <Button 
              type="button" 
              variant="ghost" 
              size="icon" 
              className="h-7 w-7 rounded-full hover:bg-muted" 
              onClick={() => window.open(currentUrl, '_blank')}
              title="Open in new window (Bypass restrictions)"
            >
              <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
          </div>
        </form>
      </div>

      {/* Embedded Iframe */}
      <div className="flex-1 w-full bg-white relative">
        <iframe
          key={key}
          src={currentUrl}
          className="w-full h-full border-0 absolute inset-0"
          title="Embedded Browser"
          sandbox="allow-same-origin allow-scripts allow-popups allow-forms"
        />
      </div>
      
      {/* Notice */}
      <div className="px-3 py-1.5 bg-red-500/10 text-red-700 text-xs flex justify-between border-t border-red-500/20 items-center">
        <span><strong>Security Restriction:</strong> Major sites (ChatGPT, Google, Facebook) actively block being loaded inside iframes ("X-Frame-Options"). You cannot bypass this in a web app. Click the <strong>External Link icon</strong> in the URL bar to open them normally!</span>
      </div>
    </div>
  );
}
