#!/usr/bin/env python3
"""Qualification-only host entry. Ordinary application commands do not need Python.

The outer observer waits for the actual guardian; the guardian keeps the original
session leader unreaped through closed spawn admission and its final native census.
No receipt asserts its own future exit. This does not own Docker daemon resources.
"""
import os, sys, time, signal, mmap, struct, select
START=time.monotonic();ORIGINAL_OBSERVER=os.getpid()
signal.signal(signal.SIGCHLD,signal.SIG_DFL)
TERM_REQUESTED=False
def request_termination(_signal,_frame):
 global TERM_REQUESTED
 TERM_REQUESTED=True
signal.signal(signal.SIGTERM,request_termination)
# phase, selected budget ms, node pid, worker status, close-spawn barrier
STATE=mmap.mmap(-1,56);STATE[:]=struct.pack('qqqqqqq',0,433821000,0,0,0,0,0)
def state():return struct.unpack('qqqqqqq',STATE[:])
def put(index,value):struct.pack_into('q',STATE,index*8,value)
def owned_file(path,limit):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
 try:
  a=os.fstat(fd)
  if a.st_mode&0o170000!=0o100000 or a.st_nlink!=1 or a.st_uid!=os.getuid() or a.st_mode&0o777!=0o600 or not 0<a.st_size<=limit:raise RuntimeError('private-file-refused')
  raw=b''
  while len(raw)<a.st_size:
   chunk=os.read(fd,min(65536,a.st_size-len(raw)))
   if not chunk:raise RuntimeError('private-file-short-read')
   raw+=chunk
  z=os.fstat(fd)
  if (a.st_ino,a.st_size,a.st_mtime_ns,a.st_ctime_ns)!=(z.st_ino,z.st_size,z.st_mtime_ns,z.st_ctime_ns):raise RuntimeError('private-file-changed')
  return raw
 finally:os.close(fd)
# No filesystem, IPC handshake or Popen is needed before this guardian exists.
out_read,out_write=os.pipe();err_read,err_write=os.pipe()
guardian=os.fork()
if guardian:
 import json,hashlib
 os.close(out_write);os.close(err_write)
 pipes={out_read:'stdout',err_read:'stderr'};captured={'stdout':bytearray(),'stderr':bytearray()};eof=set()
 for fd in pipes:os.set_blocking(fd,False)
 deadline=START+433821;abort_sent=False;term_forwarded=False;term_forward_error=None;guardian_waited=False
 while True:
  if TERM_REQUESTED and not term_forwarded and not guardian_waited:
   # O alone reaps G. Consume the request while this original child is reserved.
   term_forwarded=True
   try:os.kill(guardian,signal.SIGTERM)
   except OSError as error:term_forward_error={'errorType':type(error).__name__,'errno':error.errno,'reason':str(error)[:256]}
  phase,budget,node,status,barrier,post_start,attempts=state();deadline=min(START+budget/1000,START+300 if phase==0 else post_start/1e9+300 if phase==2 else START+budget/1000)
  for fd in select.select(list(pipes),[],[],.01)[0]:
   chunk=os.read(fd,65536)
   if not chunk:eof.add(pipes.pop(fd));os.close(fd)
   else:
    captured[pipes[fd]].extend(chunk)
    if sum(map(len,captured.values()))>8388608:os.kill(guardian,signal.SIGKILL);os.waitpid(guardian,0);os._exit(1)
  got,wait=os.waitpid(guardian,os.WNOHANG) if not pipes else (0,0)
  if got:
   guardian_waited=True
   # The terminal belongs to the actually waited guardian, not this observer.
   code=os.waitstatus_to_exitcode(wait)
   if term_forward_error is not None:
    os.write(2,(json.dumps({'kind':'qualified-termination-forward-refused',**term_forward_error})+'\n').encode())
   summary=(json.dumps({'kind':'actual-guardian-wait','processId':guardian,'exitCode':code,'actualWait':True,'bothEOF':len(eof)==2,'stdout':bytes(captured['stdout']).decode('utf8',errors='replace'),'stderr':bytes(captured['stderr']).decode('utf8',errors='replace')})+'\n').encode()
   offset=0
   while offset<len(summary):offset+=os.write(1,summary[offset:])
   try:
    release_path=sys.argv[2] if len(sys.argv)==3 and sys.argv[1]=='--release' else ''
    release_bytes=owned_file(release_path,1048576)
    release=json.loads(release_bytes);directory=release['outputDirectory']
    try:
     sidecar_bytes=owned_file(directory+'/ownership-sidecar.json',1048576)
    except FileNotFoundError:sidecar_bytes=None
    terminal={'version':1,'kind':'independent-guardian-tool-terminal','invocationId':release['invocationId'],'releaseDigest':hashlib.sha256(release_bytes).hexdigest(),'sidecarDigest':hashlib.sha256(sidecar_bytes).hexdigest() if sidecar_bytes is not None else None,'processId':guardian,'observerProcessId':os.getpid(),'exitCode':code,'signal':None if code>=0 else -code,'bothEOF':len(eof)==2,'actualWait':True,'forced':False,'unknown':code!=0 or sidecar_bytes is None or term_forward_error is not None}

    for label,data_bytes in captured.items():
     fd=os.open(directory+'/guardian-'+label+'.log',os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);offset=0
     while offset<len(data_bytes):offset+=os.write(fd,data_bytes[offset:])
     os.close(fd)
    raw=(json.dumps(terminal,sort_keys=True)+'\n').encode();fd=os.open(directory+'/guardian-tool-terminal.json',os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.write(fd,raw);os.close(fd)
   except BaseException:
    os.write(2,b'Qualified guardian terminal publication refused\n');os._exit(1)
   os._exit(0 if code==0 and term_forward_error is None else 1)
  if time.monotonic()>=deadline-.25 and not abort_sent:
   try:os.kill(guardian,signal.SIGUSR1)
   except ProcessLookupError:pass
   abort_sent=True
  if time.monotonic()>=deadline:
   # G owns its unreaped leader. Do not infer or signal a group from G's PID.
   os.kill(guardian,signal.SIGKILL);os.waitpid(guardian,0);os._exit(1)
  time.sleep(.01)

os.close(out_read);os.close(err_read);os.dup2(out_write,1);os.dup2(err_write,2);os.close(out_write);os.close(err_write)
# Load publication codecs before a reserved worker can exist. The outer
# observer is already armed and can kill this still childless guardian.
import json,hashlib,pathlib
worker_out,worker_write=os.pipe();worker_err,worker_error_write=os.pipe()
leader=os.fork()
if leader:
 os.close(worker_write);os.close(worker_error_write)
 reserved=True;leader_wait=None;abort_requested=False;term_requested=False
 signals=[];census_records=[];active_census=None
 worker_pipes={worker_out:'stdout',worker_err:'stderr'};worker_raw={'stdout':bytearray(),'stderr':bytearray()};worker_eof=set()
 for fd in worker_pipes:os.set_blocking(fd,False)
 def abort_guardian(_signal,_frame):
  global abort_requested
  abort_requested=True
 signal.signal(signal.SIGUSR1,abort_guardian)
 def signal_owned(target,kind,number):
  event={'target':target,'kind':kind,'signal':number,'sent':False,'errno':None}
  try:
   if kind=='reserved-group':
    if not reserved:raise RuntimeError('group-authority-disarmed')
    os.killpg(target,number)
   else:os.kill(target,number)
   event['sent']=True
  except OSError as error:event['errno']=error.errno
  except RuntimeError:event['refused']='authority-disarmed'
  signals.append(event);return event
 def save(path,value):
  raw=(json.dumps(value,sort_keys=True)+'\n').encode()
  if len(raw)>8388608:raise RuntimeError('ownership-evidence-cap')
  fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
  try:
   offset=0
   while offset<len(raw):offset+=os.write(fd,raw[offset:])
   os.fsync(fd)
  finally:os.close(fd)
 def step_census(item):
  for fd in select.select(list(item['pipes']),[],[],0)[0]:
   if item['bytes']>=65537:continue # Cap refusal is not EOF.
   try:chunk=os.read(fd,min(65536,65537-item['bytes']))
   except OSError as error:item['errors'].append({'stage':'read','errno':error.errno});item['pipes'].pop(fd);os.close(fd);continue
   if not chunk:item['eof'].add(item['pipes'].pop(fd));os.close(fd)
   else:item['raw'][item['pipes'][fd]].extend(chunk);item['bytes']+=len(chunk)
  if not item['reaped']:
   try:
    got,status=os.waitpid(item['pid'],os.WNOHANG)
    if got:item['reaped']=True;item['status']=status
   except OSError as error:item['errors'].append({'stage':'wait','errno':error.errno});item['waitUnknown']=True
 def kill_census(item):
  if not item['reaped'] and not item['waitUnknown'] and not item['killAttempted']:
   item['killAttempted']=True;signal_owned(item['pid'],'owned-census-child',signal.SIGKILL)
 def census_record(item,started,admission_closed):
  stdout=bytes(item['raw']['stdout']);stderr=bytes(item['raw']['stderr']);rows=None;parse_error=None
  try:
   rows=[]
   for line in stdout.decode('ascii').splitlines():
    fields=line.split()
    if len(fields)!=4:raise ValueError()
    pid,pgid,ppid=map(int,fields[:3])
    if pgid==leader:rows.append({'pid':pid,'pgid':pgid,'ppid':ppid,'state':fields[3]})
  except (ValueError,UnicodeError):parse_error='native-census-shape';rows=None
  elapsed=(time.monotonic()-started)*1000
  complete=item['reaped'] and len(item['eof'])==2 and not item['errors'] and not item['waitUnknown']
  code=os.waitstatus_to_exitcode(item['status']) if item['reaped'] else None
  return {'command':['/bin/ps','-axo','pid=,pgid=,ppid=,stat='],'processId':item['pid'],'exitCode':code,'actualWait':item['reaped'],'bothEOF':len(item['eof'])==2,'stdoutEOF':'stdout' in item['eof'],'stderrEOF':'stderr' in item['eof'],'stdout':stdout.decode('ascii',errors='replace'),'stderr':stderr.decode('ascii',errors='replace'),'stdoutHex':stdout.hex(),'stderrHex':stderr.hex(),'bytes':item['bytes'],'elapsedMs':elapsed,'rows':rows,'errors':item['errors'],'parseError':parse_error,'leaderUnreapedAtCapture':reserved,'spawnAdmissionClosed':admission_closed,'admitted':complete and code==0 and not stderr and item['bytes']<=65536 and elapsed<=1000 and rows is not None,'unknown':not complete,'killAttempted':item['killAttempted']}
 def fixed_census(admission_closed):
  global active_census
  if active_census is not None:raise RuntimeError('prior-census-child-unresolved')
  started=time.monotonic();read_fd,write_fd=os.pipe();error_fd,error_write=os.pipe()
  pid=os.fork()
  if pid==0:
   try:
    os.dup2(write_fd,1);os.dup2(error_write,2);os.close(read_fd);os.close(error_fd);os.close(write_fd);os.close(error_write)
    os.execv('/bin/ps',['/bin/ps','-axo','pid=,pgid=,ppid=,stat='])
   except BaseException:
    try:os.write(2,b'fixed-native-census-exec-refused\n')
    except OSError:pass
   os._exit(127) # Never enter the guardian parent's exception/cleanup branch.
  os.close(write_fd);os.close(error_write)
  item={'started':started,'pid':pid,'pipes':{read_fd:'stdout',error_fd:'stderr'},'raw':{'stdout':bytearray(),'stderr':bytearray()},'eof':set(),'bytes':0,'reaped':False,'status':None,'waitUnknown':False,'errors':[],'killAttempted':False}
  active_census=item
  for fd in item['pipes']:os.set_blocking(fd,False)
  while time.monotonic()-started<1:
   step_census(item)
   if item['reaped'] and len(item['eof'])==2:break
   if time.monotonic()-started>=.8 or item['bytes']>65536 or item['errors'] or abort_requested:kill_census(item)
   time.sleep(.001)
  record=census_record(item,started,admission_closed);census_records.append(record)
  if item['reaped'] and len(item['eof'])==2:active_census=None
  return record
 def drain_worker():
  for fd in select.select(list(worker_pipes),[],[],0)[0]:
   remaining=8388609-sum(map(len,worker_raw.values()))
   if remaining<=0:continue # A capture cap is refusal, never an empty-read EOF.
   try:chunk=os.read(fd,min(65536,remaining))
   except OSError:worker_pipes.pop(fd);os.close(fd);continue
   if not chunk:worker_eof.add(worker_pipes.pop(fd));os.close(fd)
   else:worker_raw[worker_pipes[fd]].extend(chunk)
 def wait_worker(deadline):
  global reserved,leader_wait
  # Disarm all group signaling BEFORE the sole reaping operation. The original
  # identity remains unreaped until this loop observes its actual terminal.
  reserved=False
  while True:
   drain_worker()
   if leader_wait is None:
    try:
     got,status=os.waitpid(leader,os.WNOHANG)
     if got:leader_wait=(got,status)
    except OSError:break
   if leader_wait is not None and len(worker_eof)==2:return True
   if sum(map(len,worker_raw.values()))>8388608:return False
   if time.monotonic()>=deadline:return False
   time.sleep(.001)
  return False
 try:
  while True:
   if abort_requested:raise RuntimeError('independent-observer-deadline')
   if os.getppid()!=ORIGINAL_OBSERVER:raise RuntimeError('independent-observer-lost')
   phase,budget,node,status,barrier,post_start,attempts=state();elapsed=(time.monotonic()-START)*1000
   cutoff=min(budget,300000 if phase==0 else (post_start/1e9-START)*1000+300000 if phase==2 else budget)
   graceful_request=TERM_REQUESTED and reserved and leader_wait is None and phase==1 and node>0 and status==0 and barrier==0
   if not term_requested and (graceful_request or elapsed>=cutoff-70000 and node!=0):
    # G alone reaps R. Preflight/construction requests wait for its main Node.
    term_requested=True
    forwarded=signal_owned(leader,'owned-reserved-leader',signal.SIGTERM)
    if not forwarded['sent']:raise RuntimeError('termination-forward-refused')
   if elapsed>=cutoff-10000:raise RuntimeError('qualified-hard-deadline')
   if status==1 and barrier==1:break
   if status<0:raise RuntimeError('qualified-worker-refused')
   time.sleep(.01)
  capture=fixed_census(True)
  rows=capture['rows']
  if not capture['admitted'] or len(rows)!=1 or rows[0]['pid']!=leader:raise RuntimeError('qualified-final-census-refused')
  put(3,2)
  if not wait_worker(START+cutoff/1000):raise RuntimeError('qualified-worker-terminal-or-eof-deadline')
  waited,wait=leader_wait;code=os.waitstatus_to_exitcode(wait)
  if code!=0:raise RuntimeError('qualified-worker-terminal')
  release_path=sys.argv[2];release_bytes=owned_file(release_path,1048576);release=json.loads(release_bytes);directory=release['outputDirectory']
  save(directory+'/final-census.json',capture)
  worker=json.loads(owned_file(directory+'/worker-result.json',1048576))
  sidecar={key:release[key] for key in ['invocationId','entry','sourceFingerprint','requirementFingerprint','planDigest']}
  sidecar.update({'version':1,'kind':'external-reserved-soak-ownership','processOwnership':'reserved-supervisor','outerBudgetMs':state()[1],'releaseDigest':hashlib.sha256(release_bytes).hexdigest(),'capsuleDigest':worker['capsuleDigest'],'guardianStart':{'guardianPid':os.getpid(),'reservedLeaderPid':leader,'reservedGroupId':leader,'leaderUnreaped':True},'workerTerminal':{'processId':waited,'exitCode':code,'signal':None,'bothEOF':len(worker_eof)==2,'actualWait':True},'nodeTerminal':worker['nodeTerminal'],'finalCensus':{'leaderUnreaped':True,'spawnAdmissionClosed':True,'unknown':False,'unexpectedMembers':[],'nativeCaptureComplete':True,'captureDigest':hashlib.sha256(owned_file(directory+'/final-census.json',8388608)).hexdigest()}})
  save(directory+'/ownership-sidecar.json',sidecar);os._exit(0)
 except BaseException as error:
  # Refused group signals (including EPERM for an all-zombie group) never mask
  # the primary refusal or abort actual child/EOF observation.
  phase,budget,node,status,barrier,post_start,attempts=state()
  failure_cutoff=min(budget,300000 if phase==0 else (post_start/1e9-START)*1000+300000 if phase==2 else budget)
  deadline=min(START+failure_cutoff/1000,time.monotonic()+10)
  if reserved:signal_owned(leader,'reserved-group',signal.SIGKILL)
  while active_census is not None and time.monotonic()<deadline:
   kill_census(active_census);step_census(active_census)
   if active_census['reaped'] and len(active_census['eof'])==2:
    cleanup_record=census_record(active_census,active_census['started'],False);cleanup_record['stage']='census-child-failure-cleanup';census_records.append(cleanup_record)
    active_census=None;break
   time.sleep(.001)
  cleanup_capture=None;group_dead=False
  if reserved and active_census is None and time.monotonic()+1<deadline:
   try:
    cleanup_capture=fixed_census(False)
    group_dead=cleanup_capture['admitted'] and any(row['pid']==leader and row['state'].startswith('Z') for row in cleanup_capture['rows']) and all(row['state'].startswith('Z') for row in cleanup_capture['rows'])
   except BaseException:pass
  if reserved and not group_dead:
   signal_owned(leader,'owned-reserved-leader',signal.SIGKILL)
   if active_census is None and time.monotonic()+1<deadline:
    try:
     cleanup_capture=fixed_census(False);group_dead=cleanup_capture['admitted'] and any(row['pid']==leader and row['state'].startswith('Z') for row in cleanup_capture['rows']) and all(row['state'].startswith('Z') for row in cleanup_capture['rows'])
    except BaseException:pass
  # No group signal is armed after this point. Preserve any obtainable actual
  # original R wait and pipe facts even when descendant cleanup stays UNKNOWN.
  closed=wait_worker(deadline)
  census_closed=active_census is None and all(capture['actualWait'] and capture['bothEOF'] and not capture['errors'] and not capture['unknown'] and capture['bytes']<=65536 for capture in census_records)
  cleanup_known=closed and group_dead and census_closed and state()[2]==0
  failure={'version':1,'kind':'qualified-ownership-refusal','errorType':type(error).__name__,'reason':str(error) if type(error) is RuntimeError else 'native-refusal','leaderProcessId':leader,'leaderActuallyWaited':leader_wait is not None,'leaderExitCode':os.waitstatus_to_exitcode(leader_wait[1]) if leader_wait else None,'workerBothEOF':len(worker_eof)==2,'workerStdoutHex':bytes(worker_raw['stdout']).hex(),'workerStderrHex':bytes(worker_raw['stderr']).hex(),'signals':signals,'censuses':census_records,'nodeConstructionAttempts':state()[6],'nodeUnresolved':state()[2]!=0,'completeFailureCleanup':cleanup_known,'censusChildrenClosed':census_closed,'unknown':not cleanup_known}
  try:
   release_bytes=owned_file(sys.argv[2],1048576);release=json.loads(release_bytes);save(release['outputDirectory']+'/ownership-failure.json',failure)
  except BaseException:pass
  try:os.write(1,(json.dumps(failure)+'\n').encode())
  except OSError:pass
  os._exit(1)

os.close(worker_out);os.close(worker_err);os.dup2(worker_write,1);os.dup2(worker_error_write,2);os.close(worker_write);os.close(worker_error_write)
os.setsid()
ACTIVE_CHILD=None;TERM_REQUESTED=False;NODE_OBSERVATION=None

def forward_term(_signal,_frame):
 # A signal handler never targets a numeric child PID or reaps a child. The
 # sole Popen owner handles this request while it still owns that exact child.
 global TERM_REQUESTED
 TERM_REQUESTED=True
signal.signal(signal.SIGTERM,forward_term)
import json,hashlib,pathlib,subprocess,selectors,stat
os.umask(0o077)
def publish(path,value):
 raw=(json.dumps(value,sort_keys=True)+'\n').encode();fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 try:
  offset=0
  while offset<len(raw):offset+=os.write(fd,raw[offset:])
  os.fsync(fd)
 finally:os.close(fd)
def collect_node(argv,directory,prefix,env,deadline,byte_limit):
 global ACTIVE_CHILD,TERM_REQUESTED,NODE_OBSERVATION
 put(2,-1);put(6,state()[6]+1)
 child=subprocess.Popen(argv,cwd=str(root),env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=False)
 ACTIVE_CHILD=child;put(2,child.pid)
 selector=selectors.DefaultSelector();streams={};digests={};eof=set();total=0;terminal=None;term_count=0
 for label,pipe in [('stdout',child.stdout),('stderr',child.stderr)]:
  os.set_blocking(pipe.fileno(),False);selector.register(pipe,selectors.EVENT_READ,label)
  streams[label]=os.open(str(directory/(prefix+'-'+label+'.log')),os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);digests[label]=hashlib.sha256()
 try:
  while terminal is None or selector.get_map():
   if TERM_REQUESTED:
    if terminal is None:
     # No other owner polls/reaps this child. A just-exited child is still
     # unreaped here, so its identity cannot have been reused.
     try:os.kill(child.pid,signal.SIGTERM);term_count+=1
     except ProcessLookupError:pass
    TERM_REQUESTED=False
   code=child.poll()
   if code is not None:terminal=code
   if terminal is not None and not selector.get_map():break
   if time.monotonic()>=deadline:raise RuntimeError('owned-node-terminal-or-eof-deadline')
   if not selector.get_map():time.sleep(.01);continue
   for key,_ in selector.select(min(.01,max(0,deadline-time.monotonic()))):
    chunk=os.read(key.fileobj.fileno(),min(65536,byte_limit+1-total))
    if not chunk:eof.add(key.data);selector.unregister(key.fileobj);key.fileobj.close();continue
    total+=len(chunk);offset=0
    while offset<len(chunk):offset+=os.write(streams[key.data],chunk[offset:])
    digests[key.data].update(chunk)
    if total>byte_limit:raise RuntimeError('owned-node-output-cap')
 finally:
  NODE_OBSERVATION={'processId':child.pid,'returnCode':terminal,'exitCode':terminal if terminal is not None and terminal>=0 else None,'signal':signal.Signals(-terminal).name if terminal is not None and terminal<0 else None,'actualWait':terminal is not None,'stdoutEOF':'stdout' in eof,'stderrEOF':'stderr' in eof,'bothEOF':len(eof)==2,'bytes':total,'termRequestsSent':term_count,'argvDigest':hashlib.sha256(json.dumps(argv,separators=(',',':')).encode()).hexdigest()}
  for label,fd in streams.items():
   os.fsync(fd);os.close(fd);NODE_OBSERVATION[label+'Digest']=digests[label].hexdigest()
  # Keep the handle and shared uncertainty until actual terminal AND both EOF.
  # Failure cleanup sees the unresolved state rather than a fictitious no-child.
  if terminal is not None and len(eof)==2:ACTIVE_CHILD=None;put(2,0)
 publish(str(directory/(prefix+'-terminal.json')),NODE_OBSERVATION)
 return NODE_OBSERVATION

try:
 if len(sys.argv)!=3 or sys.argv[1]!='--release':raise RuntimeError('fixed-entry-required')
 release_bytes=owned_file(sys.argv[2],1048576);release=json.loads(release_bytes)
 required={'version','executionAuthorized','invocationId','entry','root','nodeExecutable','nodeDigest','inputPath','inputDigest','profilePath','profileDigest','outputDirectory','capsulePath','sourceFingerprint','requirementFingerprint','planDigest','sourcePins','priorBindingPath','priorBindingDigest'}
 if set(release)!=required or release['version']!=1 or release['executionAuthorized'] is not True:raise RuntimeError('execution-release-refused')
 root=pathlib.Path(release['root']).resolve();entry=release['entry'];profile_bytes=owned_file(release['profilePath'],65536);profile=json.loads(profile_bytes)
 if hashlib.sha256(profile_bytes).hexdigest()!=release['profileDigest'] or set(profile)!={'dockerExecutable','dockerDigest','dockerHost','dockerConfig'}:raise RuntimeError('cli-profile-refused')
 if not profile['dockerHost'].startswith('unix:///') or not os.path.isabs(profile['dockerExecutable']) or not os.path.isabs(profile['dockerConfig']):raise RuntimeError('unix-cli-profile-required')
 config=pathlib.Path(profile['dockerConfig']);s=config.lstat()
 if not stat.S_ISDIR(s.st_mode) or s.st_uid!=os.getuid() or stat.S_IMODE(s.st_mode)!=0o700 or config.resolve()!=config:raise RuntimeError('private-docker-config-required')
 # No contexts, credential helpers, plugins or remote transports enter this profile.
 if sorted(p.name for p in config.iterdir())!=['config.json'] or json.loads(owned_file(str(config/'config.json'),4096))!={}:raise RuntimeError('minimal-docker-config-required')
 # This qualification host uses the doctor-proven Node24.18.1 binary. Its
 # exact120957760-byte pin is distinct from Docker's unchanged64MiB limit.
 pinned_node_bytes=120957760
 pinned_node_digest='f480e325ee0ca9cb9eef00b5ca6057a2a104807a1b073f1bc373a55c67facff5'
 for role,path,digest in [('node',release['nodeExecutable'],release['nodeDigest']),('docker',profile['dockerExecutable'],profile['dockerDigest'])]:
  p=pathlib.Path(path);before=p.lstat()
  if p.resolve()!=p or not stat.S_ISREG(before.st_mode) or before.st_mode&0o022 or before.st_uid not in [0,os.getuid()]:raise RuntimeError('pinned-native-executable-refused')
  if role=='node':
   if before.st_size!=pinned_node_bytes or digest!=pinned_node_digest:raise RuntimeError('pinned-node-runtime-refused')
  elif before.st_size>67108864:raise RuntimeError('pinned-docker-executable-refused')
  fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
  try:
   opened=os.fstat(fd);hasher=hashlib.sha256();offset=0
   while offset<before.st_size:
    chunk=os.read(fd,min(65536,before.st_size-offset))
    if not chunk:raise RuntimeError('pinned-executable-short-read')
    hasher.update(chunk);offset+=len(chunk)
   after=os.fstat(fd)
   metadata=lambda value:(value.st_dev,value.st_ino,value.st_size,value.st_mtime_ns,value.st_ctime_ns)
   if metadata(before)!=metadata(opened) or metadata(opened)!=metadata(after) or hasher.hexdigest()!=digest:raise RuntimeError('pinned-native-executable-refused')
  finally:os.close(fd)
 for relative,digest in release['sourcePins'].items():
  p=root/relative
  if p.resolve()!=p or not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=digest:raise RuntimeError('source-pin-refused')
 input_bytes=owned_file(release['inputPath'],131072)
 if hashlib.sha256(input_bytes).hexdigest()!=release['inputDigest']:raise RuntimeError('input-binding-refused')
 data=json.loads(input_bytes)
 if entry in ['controlled','controlled-direct-writer']:
  duration=data.get('stopAfterMs')
  if type(duration) is not int or not 1000<=duration<=900000:raise RuntimeError('controlled-duration-refused')
  budget=duration+1821000
 elif entry in ['production','production-direct-writer']:budget=433821000
 elif entry=='resume':budget=1083000
 elif entry=='portable':budget=3316000
 else:raise RuntimeError('closed-entry-refused')
 # Pin the exact owner input, including CLI operation/grace limits, before Node.
 if entry!='portable':
  docker=data['docker']
  if docker.get('dockerExecutable')!=profile['dockerExecutable'] or docker.get('dockerConfig')!=profile['dockerConfig'] or docker.get('dockerHost')!=profile['dockerHost'] or docker['limits']['operationMs']!=30000 or docker['limits']['stopGraceSeconds']!=30:raise RuntimeError('docker-owner-binding-refused')
 directory=pathlib.Path(release['outputDirectory'])
 if entry=='resume':
  expected_receipt=str(directory/'resume-result.json')
  if not directory.is_absolute() or directory.resolve()!=directory or data.get('receiptPath')!=expected_receipt or release['capsulePath']!=expected_receipt:raise RuntimeError('resume-result-binding-refused')
  if os.path.lexists(directory):raise RuntimeError('fresh-ownership-output-required')
 if directory.exists():raise RuntimeError('fresh-ownership-output-required')
 directory.mkdir(mode=0o700)
 # The caller supplies only exact independently bound prior evidence, never an
 # ownership boolean. Production matches the functional reference's real result;
 # resume matches the actual pause checkpoint before stopped-Source admission.
 prior=release['priorBindingPath'];preflight_argv=None
 if entry in ['production','production-direct-writer','resume']:
  prior_bytes=owned_file(prior,1048576)
  if hashlib.sha256(prior_bytes).hexdigest()!=release['priorBindingDigest']:raise RuntimeError('prior-binding-digest-refused')
  prior_binding=json.loads(prior_bytes);prior_expected=prior_binding['expected'];prior_paths=prior_binding['paths']
  for key in ['sourceFingerprint','requirementFingerprint','planDigest']:
   if prior_expected[key]!=release[key]:raise RuntimeError('prior-source-binding-refused')
  if entry=='resume':
   if prior_expected['entry'] not in ['controlled','production']:raise RuntimeError('prior-coordinator-required')
   if pathlib.Path(prior_paths['capsule']).resolve()!=pathlib.Path(data['checkpointPath']).resolve() or hashlib.sha256(owned_file(data['checkpointPath'],2097152)).hexdigest()!=prior_expected['capsuleDigest']:raise RuntimeError('prior-checkpoint-binding-refused')
   preflight_argv=[release['nodeExecutable'],'--import','tsx',str(root/'scripts/lib/ltm-soak-qualified-owner.ts'),'--verify-binding',prior]
  else:
   approval=json.loads(owned_file(data['readinessApprovalPath'],2097152));reference=approval['functionalReference']
   if prior_expected['entry']!='portable' or pathlib.Path(prior_paths['capsule']).resolve()!=pathlib.Path(reference['resultPath']).resolve():raise RuntimeError('qualified-portable-reference-refused')
   preflight_argv=[release['nodeExecutable'],'--import','tsx',str(root/'scripts/verify-ltm-portable.ts'),'--verify-qualified','--binding',prior]
 elif prior is not None or release['priorBindingDigest'] is not None:raise RuntimeError('unexpected-prior-binding')
 env={key:os.environ[key] for key in ['PATH','HOME','TMPDIR','NVM_BIN','PNPM_HOME'] if key in os.environ};env.update({'DOCKER_HOST':profile['dockerHost'],'DOCKER_CONFIG':profile['dockerConfig'],'DOCKER_CONTEXT':''})
 if preflight_argv:
  observed=collect_node(preflight_argv,directory,'prior-preflight',env,START+300,1048576)
  if observed['returnCode']!=0:raise RuntimeError('qualified-prior-preflight-refused')
 flags={'controlled':'--qualified-controlled-input','production':'--qualified-production-input','controlled-direct-writer':'--qualified-controlled-writer-input','production-direct-writer':'--qualified-production-writer-input','resume':'--qualified-resume-input'}
 if entry=='portable':argv=[release['nodeExecutable'],'--import','tsx',str(root/'scripts/verify-ltm-portable.ts'),'--qualified-out',data['out'],'--docker-profile',release['profilePath']]
 else:argv=[release['nodeExecutable'],'--import','tsx',str(root/'scripts/measure-ltm-soak.ts'),flags[entry],release['inputPath']]
 put(1,budget);put(0,1)
 observed=collect_node(argv,directory,'node',env,START+budget/1000,8388608)
 put(5,time.monotonic_ns());put(0,2)
 if observed['returnCode']!=0:raise RuntimeError('application-terminal-refused')
 capsule=pathlib.Path(release['capsulePath']);capsule_bytes=owned_file(str(capsule),16777216)
 publish(str(directory/'worker-result.json'),{'capsuleDigest':hashlib.sha256(capsule_bytes).hexdigest(),'nodeTerminal':observed})
 # No command/helper may start after this barrier. Only G's fixed census follows.
 put(4,1);put(3,1)
 while state()[3]!=2:time.sleep(.01)
 os._exit(0)
except BaseException as error:
 try:
  if 'directory' in locals() and directory.is_dir():publish(str(directory/'worker-failure.json'),{'version':1,'kind':'qualified-entry-refusal','errorType':type(error).__name__,'reason':str(error) if type(error) is RuntimeError else 'native-refusal','nodeProcessId':ACTIVE_CHILD.pid if ACTIVE_CHILD is not None else None,'nodeTerminalUnknown':ACTIVE_CHILD is not None,'nodeObservation':NODE_OBSERVATION,'nodeConstructionAttempts':state()[6],'complete':False})
 except BaseException:pass
 try:os.write(2,(json.dumps({'kind':'qualified-entry-refusal','errorType':type(error).__name__,'reason':str(error) if type(error) is RuntimeError else 'native-refusal','nodeConstructionAttempts':state()[6],'nodeObservation':NODE_OBSERVATION})+'\n').encode())
 except OSError:pass
 put(3,-1);os._exit(1)
