import React from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Progress } from '@/components/ui/progress';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/components/ui/accordion';
import { useQuery } from '@tanstack/react-query';
import { useStudentStore } from '@/hooks/use-student-store';
import { Target, Flame, Brain, Award, Clock, ArrowRight, Activity, BookOpen, Bookmark, MessageSquare, History, Sparkles, Pencil, FileText, BookCopy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { Link, useLocation } from 'wouter';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell
} from 'recharts';

export default function StudentDashboard() {
  const [, setLocation] = useLocation();
  const { student, token, selectedBoardName, selectedStandardName, selectedBoardId, selectedStandardId, setBoardAndStandard } = useStudentStore();
  const { toast } = useToast();
  const [selectedTopics, setSelectedTopics] = React.useState<number[]>([]);
  
  
  const { data: bootstrap } = useQuery({
    queryKey: ['student', 'bootstrap'],
    queryFn: async () => {
      const res = await fetch('/api/student/bootstrap', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to load curriculum');
      return await res.json();
    },
    enabled: !!token,
    staleTime: 60_000,
  });

  const boards = bootstrap?.boards ?? [];
  const standards = (bootstrap?.standards ?? []).filter(
    (s) => !selectedBoardId || !s.boardId || s.boardId === selectedBoardId
  );

  const { data: statsData, isLoading } = useQuery({
    queryKey: ['student', 'stats', student?.id],
    queryFn: async () => {
      // If endpoint doesn't exist, this will fallback gracefully.
      try {
        const res = await fetch(`/api/student/stats?userId=${student?.id}`);
        if (!res.ok) return null;
        return res.json();
      } catch (e) {
        return null;
      }
    },
    enabled: !!token && !!student?.id,
  });

  const streak = statsData?.streak ?? 0;
  const realSolved = statsData?.totalAttempted ?? 0;
  const realAccuracy = statsData?.accuracy ?? 0;
  const testsTaken = statsData?.testsTaken ?? 0;
  const totalTimeSpent = statsData?.totalTimeSpent ?? 0; // in hours

  const performanceData = statsData?.performanceHistory ?? [];

  const { data: curriculumData, isLoading: loadingCurriculum } = useQuery({
    queryKey: ['student', 'curriculum-tree', selectedBoardId, selectedStandardId],
    queryFn: async () => {
      const res = await fetch(
        `/api/student/curriculum-tree?boardId=${selectedBoardId || ''}&standardId=${selectedStandardId || ''}`
      );
      if (!res.ok) throw new Error('Failed to load curriculum tree');
      return (await res.json()) as { data: any[] };
    },
    enabled: !!token && !!student && !!selectedBoardId && !!selectedStandardId,
  });

  const subjectsList = curriculumData?.data ?? [];
  const defaultColors = ['#3b82f6', '#8b5cf6', '#10b981', '#f59e0b', '#ec4899', '#06b6d4'];
  const defaultIcons = [
    'https://img.icons8.com/fluency/96/math.png',
    'https://img.icons8.com/fluency/96/test-tube.png',
    'https://img.icons8.com/fluency/96/physics.png',
    'https://img.icons8.com/fluency/96/globe.png',
    'https://img.icons8.com/fluency/96/biotech.png',
    'https://img.icons8.com/fluency/96/book.png',
  ];

  const subjectData = subjectsList.map((sub: any, idx: number) => ({
    id: sub.id,
    name: sub.name,
    progress: statsData?.subjectProgress?.[sub.id] ?? 0,
    color: defaultColors[idx % defaultColors.length],
    icon: defaultIcons[idx % defaultIcons.length],
    count: sub.chapters?.length || 0,
    chapters: sub.chapters || [],
  }));

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-10">
      {/* Header Section */}
      <div className="flex flex-col xl:flex-row justify-between items-center gap-4 bg-gradient-to-r from-primary/10 via-card to-card p-4 sm:p-5 rounded-2xl border shadow-sm relative overflow-hidden">
        {/* Background decorative elements */}
        <div className="absolute top-0 right-0 -mt-10 -mr-10 w-40 h-40 bg-primary/10 rounded-full blur-3xl pointer-events-none"></div>
        <div className="absolute bottom-0 left-1/4 w-32 h-32 bg-blue-500/10 rounded-full blur-3xl pointer-events-none"></div>

        <div className="flex flex-col sm:flex-row items-center gap-3 w-full xl:w-auto relative z-10">
          <div className="hidden sm:flex h-10 w-10 rounded-xl bg-primary/10 items-center justify-center border border-primary/20 shrink-0">
            <BookOpen className="h-5 w-5 text-primary" />
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-2 w-full">
            <Select 
              value={selectedBoardId ? String(selectedBoardId) : ""} 
              onValueChange={(val) => {
                const bId = Number(val);
                const bName = boards.find(b => b.id === bId)?.name || '';
                setBoardAndStandard(bId, bName, null, null);
              }}
            >
              <SelectTrigger className="w-full sm:w-[220px] h-10 rounded-xl border-primary/20 bg-background/50 backdrop-blur-sm shadow-sm font-medium">
                <SelectValue placeholder="Select Board" />
              </SelectTrigger>
              <SelectContent>
                {boards.map(b => (
                  <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select 
              value={selectedStandardId ? String(selectedStandardId) : ""} 
              onValueChange={(val) => {
                const sId = Number(val);
                const sName = standards.find(s => s.id === sId)?.name || '';
                setBoardAndStandard(selectedBoardId, selectedBoardName, sId, sName);
                toast({ title: 'Curriculum Updated', description: 'Your dashboard has been updated.' });
              }}
              disabled={!selectedBoardId}
            >
              <SelectTrigger className="w-full sm:w-[180px] h-10 rounded-xl border-primary/20 bg-background/50 backdrop-blur-sm shadow-sm font-medium">
                <SelectValue placeholder="Select Class" />
              </SelectTrigger>
              <SelectContent>
                {standards.map(s => (
                  <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex items-center gap-2 relative z-10 w-full xl:w-auto overflow-x-auto pb-1 xl:pb-0 hide-scrollbar shrink-0">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-background/80 backdrop-blur border shadow-sm text-sm font-medium shrink-0">
            <img width="20" height="20" src="https://img.icons8.com/color/48/books.png" alt="books"/>
            <span>{subjectsList.length} Subjects</span>
          </div>
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-background/80 backdrop-blur border shadow-sm text-sm font-medium shrink-0">
            <img width="20" height="20" src="https://img.icons8.com/color/48/open-book.png" alt="chapters"/>
            <span>{subjectData.reduce((acc, s) => acc + s.count, 0)} Chapters</span>
          </div>
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500/10 to-orange-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-500 font-bold text-sm shadow-sm shrink-0">
            <Flame className="h-4 w-4 fill-amber-500 text-amber-500" />
            <span>{streak} Day Streak</span>
          </div>
        </div>
      </div>

      {/* Quick Access Pills (Matching Mobile App Hierarchy) */}
      <div className="flex flex-wrap items-center gap-3">
        <Button 
          variant="secondary" 
          className="rounded-2xl bg-secondary hover:bg-secondary/80 flex items-center gap-2 font-medium"
          onClick={() => setLocation('/history')}
        >
          <History className="h-4 w-4 text-primary" />
          Recent History
        </Button>
        <Button 
          variant="secondary" 
          className="rounded-2xl bg-secondary hover:bg-secondary/80 flex items-center gap-2 font-medium"
          onClick={() => setLocation('/saved')}
        >
          <Bookmark className="h-4 w-4 text-emerald-600" />
          Saved Qs
        </Button>
        <Button 
          variant="secondary" 
          className="rounded-2xl bg-secondary hover:bg-secondary/80 flex items-center gap-2 font-medium"
          onClick={() => setLocation('/chat')}
        >
          <MessageSquare className="h-4 w-4 text-purple-600" />
          AI Assistant
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="rounded-2xl border-none shadow-md bg-gradient-to-br from-blue-500 to-blue-600 text-white overflow-hidden relative">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-blue-100 text-sm font-medium tracking-wider uppercase">Questions Practiced</CardTitle>
            <div className="p-2 bg-white/10 rounded-2xl backdrop-blur-sm">
              <img src="https://img.icons8.com/fluency/96/checked-checkbox.png" alt="Questions" className="h-6 w-6 object-contain drop-shadow" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-extrabold">{realSolved}</div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl shadow-sm border bg-card">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-muted-foreground text-sm font-medium tracking-wider uppercase">Average Accuracy</CardTitle>
            <div className="p-2 bg-emerald-500/10 rounded-2xl">
              <img src="https://img.icons8.com/fluency/96/accuracy--v1.png" alt="Accuracy" className="h-6 w-6 object-contain drop-shadow-sm" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-emerald-600">{realAccuracy}%</div>
            <Progress value={realAccuracy || 0} className="h-2 mt-3 bg-slate-100" />
          </CardContent>
        </Card>

        <Card className="rounded-2xl shadow-sm border bg-card">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-muted-foreground text-sm font-medium tracking-wider uppercase">Mock Tests Taken</CardTitle>
            <div className="p-2 bg-purple-500/10 rounded-2xl">
              <img src="https://img.icons8.com/fluency/96/exam.png" alt="Tests" className="h-6 w-6 object-contain drop-shadow-sm" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-foreground">{testsTaken}</div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl shadow-sm border bg-card">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-muted-foreground text-sm font-medium tracking-wider uppercase">Learning Time</CardTitle>
            <div className="p-2 bg-amber-500/10 rounded-2xl">
              <img src="https://img.icons8.com/fluency/96/time.png" alt="Time" className="h-6 w-6 object-contain drop-shadow-sm" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-foreground">{totalTimeSpent}h</div>
            <p className="text-muted-foreground text-xs mt-2">Total hours spent studying</p>
          </CardContent>
        </Card>
      </div>


      {/* Your Subjects Section */}
      <div>
        <h3 className="text-xl font-bold mb-4 flex items-center gap-2">
          <BookOpen className="h-5 w-5 text-primary" />
          Your Subjects
        </h3>
        <div className="w-full">
          {loadingCurriculum ? (
            <div className="space-y-4">
              {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24 w-full rounded-2xl" />)}
            </div>
          ) : subjectData.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground bg-muted/20 rounded-2xl border border-dashed">
              No subjects found for {selectedBoardName} • {selectedStandardName}. 
              <br/>
              Please ensure your curriculum configuration is correct.
            </div>
          ) : (
            <Accordion type="single" collapsible className="w-full space-y-4">
              {subjectData.map((subject: any) => {
                const Icon = subject.icon;
                return (
                  <AccordionItem 
                    key={subject.id} 
                    value={subject.id} 
                    className="border bg-card rounded-2xl px-2 sm:px-4 shadow-sm hover:border-primary/40 transition-all overflow-hidden"
                  >
                    <AccordionTrigger className="hover:no-underline py-4 px-2">
                      <div className="flex items-center justify-between w-full pr-4">
                        <div className="flex items-center gap-4">
                          <div 
                            className="h-12 w-12 rounded-2xl flex items-center justify-center shadow-sm bg-white border"
                          >
                            <img src={subject.icon} alt={subject.name} className="h-7 w-7 object-contain drop-shadow-sm" />
                          </div>
                          <div className="text-left flex flex-col gap-1">
                            <h4 className="font-bold text-lg leading-none">{subject.name}</h4>
                            <div className="flex items-center gap-2 mt-1">
                              <Badge variant="secondary" className="text-[10px] font-semibold bg-muted/50">
                                {subject.count} Chapters
                              </Badge>
                              <span className="text-xs text-muted-foreground">
                                <span style={{ color: subject.color }} className="font-bold">{subject.progress}%</span> Done
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </AccordionTrigger>
                    
                    <AccordionContent className="pb-6 px-2">
                      <div className="pt-2 border-t mt-2">
                        <div className="flex items-center justify-between mb-4">
                          <h5 className="font-semibold text-sm text-muted-foreground">Select a Chapter to begin:</h5>
                          <Button 
                            variant="default" 
                            size="sm" 
                            className="h-8 rounded-2xl shadow-sm"
                            onClick={() => setLocation(`/subject/${subject.id}`)}
                          >
                            Explore Full Subject <ArrowRight className="ml-2 h-3 w-3" />
                          </Button>
                        </div>
                        
                        {subject.chapters.length === 0 ? (
                          <div className="text-center py-6 bg-muted/20 rounded-2xl text-muted-foreground text-sm border border-dashed">
                            No chapters added to this subject yet.
                          </div>
                        ) : (
                          <div className="flex flex-col w-full gap-4">
                            <Accordion type="multiple" className="w-full space-y-3">
                              {subject.chapters.map((chapter: any) => (
                                <AccordionItem 
                                  key={chapter.id} 
                                  value={String(chapter.id)}
                                  className="border bg-background rounded-2xl px-4 shadow-sm"
                                >
                                  <AccordionTrigger className="hover:no-underline py-3">
                                    <div className="flex flex-col text-left">
                                      <span className="font-bold text-sm">{chapter.name}</span>
                                      <span className="text-xs text-muted-foreground">{chapter.topics?.length || 0} Topics</span>
                                    </div>
                                  </AccordionTrigger>
                                  <AccordionContent className="pb-4">
                                    {chapter.topics && chapter.topics.length > 0 ? (
                                      <div className="flex flex-col gap-3 pt-2">
                                        {chapter.topics.map((topic: any) => (
                                          <div key={topic.id} className="flex items-center space-x-3 p-2 rounded-xl hover:bg-muted/50 transition-colors">
                                            <Checkbox 
                                              id={`topic-${topic.id}`}
                                              checked={selectedTopics.includes(topic.id)}
                                              onCheckedChange={(checked) => {
                                                if (checked) {
                                                  setSelectedTopics(prev => [...prev, topic.id]);
                                                } else {
                                                  setSelectedTopics(prev => prev.filter(id => id !== topic.id));
                                                }
                                              }}
                                            />
                                            <label 
                                              htmlFor={`topic-${topic.id}`} 
                                              className="text-sm font-medium leading-none cursor-pointer flex-1"
                                            >
                                              {topic.name}
                                            </label>
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <div className="text-xs text-muted-foreground py-2 italic">No topics available</div>
                                    )}
                                  </AccordionContent>
                                </AccordionItem>
                              ))}
                            </Accordion>
                            
                            
                          </div>
                        )}
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                );
              })}
            </Accordion>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Chart */}
        <Card className="lg:col-span-3 rounded-2xl shadow-sm border bg-card">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Performance Trends</CardTitle>
                <CardDescription>Your mock test scores over the last 7 days</CardDescription>
              </div>
              <Activity className="h-5 w-5 text-primary opacity-50" />
            </div>
          </CardHeader>

          <CardContent>
            {performanceData.length > 0 ? (
              <div className="h-[250px] w-full mt-4">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={performanceData}>
                    <defs>
                      <linearGradient id="colorScore" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#6b7280' }} dy={10} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#6b7280' }} />
                    <Tooltip 
                      contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                    />
                    <Line 
                      type="monotone" 
                      dataKey="score" 
                      stroke="#3b82f6" 
                      strokeWidth={3}
                      dot={{ r: 4, strokeWidth: 2, fill: '#fff' }}
                      activeDot={{ r: 6, fill: '#3b82f6' }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Activity className="h-12 w-12 text-muted-foreground/30 mb-3" />
                <h3 className="font-semibold text-lg text-foreground">No Performance Data Yet</h3>
                <p className="text-muted-foreground text-sm max-w-sm mt-1">
                  Start taking mock tests to see your performance trends and accuracy analysis here.
                </p>
              </div>
            )}
          </CardContent>
        </Card>


      </div>

      {/* Recent Activity */}
      <Card className="rounded-2xl shadow-sm border bg-card">
        <CardHeader>
          <CardTitle>Recent Activity</CardTitle>
          <CardDescription>Your latest practice sessions and mock exams</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <div className="h-16 w-16 rounded-2xl bg-primary/10 flex items-center justify-center mb-4">
              <Brain className="h-8 w-8 text-primary" />
            </div>
            <h3 className="font-bold text-lg text-foreground">Ready to start practicing?</h3>
            <p className="text-muted-foreground text-sm max-w-sm mt-2 mb-6">
              You haven't completed any mock tests or practice sessions recently. Dive into your curriculum to get started!
            </p>
            <Button 
              className="rounded-2xl shadow-lg shadow-primary/20 font-bold px-8"
              onClick={() => setLocation('/board-selection')}
            >
              Explore Curriculum
            </Button>
          </div>
        </CardContent>
            </Card>

      {/* Floating Topic Dashboard Actions */}
      <div 
        className={`fixed bottom-6 right-6 z-50 transition-all duration-500 ease-in-out ${selectedTopics.length > 0 ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-16 opacity-0 scale-95 pointer-events-none'}`}
      >
        <Card className="rounded-3xl shadow-2xl border-2 border-primary/20 bg-background/95 backdrop-blur-md overflow-hidden flex flex-col min-w-[320px]">
          <div className="bg-primary px-6 py-3 flex items-center justify-between">
            <span className="font-bold text-primary-foreground flex items-center gap-2">
              <Sparkles className="h-4 w-4" /> Topic Dashboard
            </span>
            <Badge variant="secondary" className="bg-white/20 text-white hover:bg-white/30 border-none">
              {selectedTopics.length} Selected
            </Badge>
          </div>
          <CardContent className="p-4 grid grid-cols-1 gap-2">
            <Button 
              variant="default" 
              className="rounded-2xl h-12 shadow-sm font-semibold flex justify-start px-4 w-full"
              onClick={() => setLocation('/test-config')}
            >
              <div className="h-8 w-8 rounded-full bg-white/20 flex items-center justify-center mr-3">
                <Pencil className="h-4 w-4 text-white" />
              </div>
              Take a Quiz
              <ArrowRight className="ml-auto h-4 w-4 opacity-50" />
            </Button>
            
            <Button 
              variant="outline" 
              className="rounded-2xl h-12 border border-muted hover:border-primary/30 hover:bg-primary/5 font-semibold flex justify-start px-4 w-full text-foreground"
              onClick={() => setLocation('/explanation')}
            >
              <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center mr-3">
                <FileText className="h-4 w-4 text-primary" />
              </div>
              Read Explanations
              <ArrowRight className="ml-auto h-4 w-4 opacity-30" />
            </Button>
            
            <Button 
              variant="outline" 
              className="rounded-2xl h-12 border border-muted hover:border-primary/30 hover:bg-primary/5 font-semibold flex justify-start px-4 w-full text-foreground"
              onClick={() => setLocation('/flashcards')}
            >
              <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center mr-3">
                <BookCopy className="h-4 w-4 text-primary" />
              </div>
              Review Flashcards
              <ArrowRight className="ml-auto h-4 w-4 opacity-30" />
            </Button>
          </CardContent>
        </Card>
      </div>

    </div>
  );
}
