const fs = require('fs');
let code = fs.readFileSync('src/student/pages/StudentDashboard.tsx', 'utf-8');

const target = `<Accordion type="multiple" className="w-full space-y-3">`;
const replacement = `<div className="flex flex-col w-full gap-4"><Accordion type="multiple" className="w-full space-y-3">`;

code = code.replace(target, replacement);

const targetEnd = `</Button>
                            </div>
                          </div>
                        )}
                      </div>
                    </AccordionContent>`;

const replacementEnd = `</Button>
                            </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </AccordionContent>`;
                    
code = code.replace(targetEnd, replacementEnd);
fs.writeFileSync('src/student/pages/StudentDashboard.tsx', code);
