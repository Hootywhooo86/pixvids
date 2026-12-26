# Downloads Node.js for Android and what it needs from Termux, checking each file. fetch-node.py aarch64|x86_64 <folder>
import hashlib,os,re,subprocess,sys
arch=sys.argv[1]; out=sys.argv[2]; site='https://packages.termux.dev/apt/termux-main'
index=subprocess.run(['curl','-sfL',f'{site}/dists/stable/main/binary-{arch}/Packages'],check=True,capture_output=True,text=True).stdout
P={}
for b in index.split('\n\n'):
    d=dict(re.findall(r'^([\w-]+): (.*)$',b,re.M))
    if d: P[d['Package']]=d
need=['nodejs-lts'];seen=[]
while need:
    n=need.pop()
    if n in seen or n not in P: continue
    seen.append(n)
    for x in P[n].get('Depends','').split(','):
        x=re.sub(r'\(.*','',x.split('|')[0]).strip()
        if x: need.append(x)
os.makedirs(out,exist_ok=True)
for n in seen:
    f=P[n]['Filename']; t=f'{out}/{n}.deb'
    subprocess.run(['curl','-sfL','-o',t,f'{site}/{f}'],check=True)
    assert hashlib.sha256(open(t,'rb').read()).hexdigest()==P[n]['SHA256'],n
    subprocess.run(['dpkg-deb','-x',t,f'{out}/root'],check=True)
print(arch,seen)
