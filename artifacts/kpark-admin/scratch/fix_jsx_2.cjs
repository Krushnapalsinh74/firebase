const fs = require('fs');
let code = fs.readFileSync('src/student/pages/StudentDashboard.tsx', 'utf-8');

const regex = /\{subject\.chapters\.length === 0 \? \([\s\S]*?No chapters added to this subject yet\.[\s\S]*?<\/div>[\s\S]*?\) : \([\s\S]*?<div className="flex flex-col w-full gap-4"><Accordion type="multiple" className="w-full space-y-3">[\s\S]*?Start Practice <ArrowRight className="ml-2 h-4 w-4" \/>[\s\S]*?<\/Button>[\s\S]*?<\/div>[\s\S]*?<\/div>[\s\S]*?<\/div>[\s\S]*?\)\}[\s\S]*?<\/div>[\s\S]*?<\/AccordionContent>/;

const newBlock = `{subject.chapters.length === 0 ? (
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
                                              id={\`topic-\${topic.id}\`}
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
                                              htmlFor={\`topic-\${topic.id}\`} 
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
                            
                            {/* Start Practice Action Bar */}
                            <div className="mt-4 p-4 bg-primary/5 rounded-2xl border border-primary/20 flex flex-col sm:flex-row items-center justify-between gap-4">
                              <div className="flex flex-col">
                                <span className="font-semibold text-sm">Selected Topics: {selectedTopics.length}</span>
                                <span className="text-xs text-muted-foreground">Select topics above to start a custom practice test.</span>
                              </div>
                              <Button 
                                disabled={selectedTopics.length === 0}
                                className="rounded-full shadow-md w-full sm:w-auto"
                                onClick={() => {
                                  toast({ title: 'Practice Starting', description: \`Starting practice for \${selectedTopics.length} topics\` });
                                }}
                              >
                                Start Practice <ArrowRight className="ml-2 h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    </AccordionContent>`;

code = code.replace(regex, newBlock);
fs.writeFileSync('src/student/pages/StudentDashboard.tsx', code);
