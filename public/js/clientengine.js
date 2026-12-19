//#region ClientEngine
function ClientEngine() {

    var self = this;
    
	this.v2Missiles = [];
	this.v2Explosions = [];
	
    this.socketId = null;
    global_socket = io.connect(socketUrl);
	this.socket = global_socket;
	
    this.socket.emit('getSocket');
    this.socket.on("setSocket", function(data){ 
		console.log("setting socket id");
		self.socketId = data.socketId; 
		global_socket_id = data.socketId; 
	});
	
	// the server sends ~22 snapshots a second. Keep a short buffer of them and
	// draw slightly in the past so there are always two to blend between
	// (see BuildRenderState), instead of jumping on each packet.
	this.socket.on("LoadDrawData", function(data){
		var gameData = data.gameData,
			now = Date.now(),
			offsetSample = now - gameData.t;

		// offset between the server clock and ours, plus the one-way trip.
		// Take the smallest sample seen (least delayed packet), and let it creep
		// up slowly in case the route gets slower.
		if (self.serverClockOffset === null || offsetSample < self.serverClockOffset) {
			self.serverClockOffset = offsetSample;
		} else {
			self.serverClockOffset += (offsetSample - self.serverClockOffset) * 0.02;
		}

		self.snapshots.push({
			t: gameData.t,
			tanks: gameData.tanks,
			damage: gameData.damage,
			missiles: gameData.draw.missiles,
			explosions: gameData.draw.explosions
		});
		if (self.snapshots.length > 60) { self.snapshots.shift(); } // e.g. still on the login screen

		self.ReconcileClientTank(gameData.tanks);
	});
	
	// when user chooses tank, 
	// the server will create random position for the tank to be drawn on canvas
	this.socket.on("LoadNewTank", function(data){
		
		var theTank = new Tank(
			data.randX, 
			data.randY, 
			data.color,
			data.angle, 
			data.socketId, 
			data.userName
		);

		if(self.socketId == data.socketId){
			self.clientTank = theTank;
		}
		
		self.tanks.push(theTank);
		
		self.socket.emit('LoadPlayers');
		
	});
	
	// after the tank is drawn for the first time on the screen,
	// load the other tanks in the match
	self.socket.on("LoadPlayers", function(data){
		
		var newTankList = [];
		
		data.players.forEach(function(player, arr, ix){
			
			//Helpers.Log(player.socketId + ": " + player.tank.angle + "; " + player.tank.gun.angle);
			
			var theTank = new Tank(
				player.tank.x, 
				player.tank.y, 
				player.tank.color,
				player.tank.angle, 
				player.socketId, 
				player.userName
			);
			
			theTank.gun.angle = -Helpers.GetRadians(player.tank.angle);
			
			newTankList.push(theTank);
			
		});
		
		self.tanks = newTankList;
				
		//Helpers.Log("Total Tanks: " + newTankList.length + " ( " + data.players.length + ")");	
		
	});
	
		
    this.startTime = new Date().getTime();

    this.loginKeyManager = new LoginKeyManager();
    this.chooseTankManager = new ChooseTankManager();

    this.showFps = true;
    this.timer_missiles = null;

    this.tanks = [];

    //this.missiles = [];
    //this.explosions = [];

    this.KEY_SPACE = 32,
    this.KEY_UP = 87,
    this.KEY_DOWN = 83,
    this.KEY_LEFT = 65,
    this.KEY_RIGHT = 68,
    this.KEY_SHIFT = 16;

    this.clientTank = null;

    // rendering / networking state
    this.snapshots = [];            // buffered LoadDrawData packets
    this.serverClockOffset = null;  // client clock - server clock (ms), incl. latency
    this.inputSeq = 0;              // sequence number of the last UpdatePosition sent
    this.pendingInputs = {};        // seq -> position we sent, until the server confirms it
    this.lastSent = null;
    this.lastSentAt = 0;
    this.lastFrameAt = null;

    /*
    var xRange = { min: 100, max: 550 },
        yRange = { min: 100, max: 400 };

    this.clientTank = new Tank(Helpers.Rand(xRange.min, xRange.max), Helpers.Rand(yRange.min, yRange.max), "red", [0, -180].rand(), 343245345, "John Doe");
    
    this.tanks.push(this.clientTank);
            
    this.tanks.push(new Tank(Helpers.Rand(xRange.min, xRange.max), Helpers.Rand(yRange.min, yRange.max), "blue", [0, -180].rand()));

    */
            
            

    $(document).keydown(function (ev) {
        //console.log(ev.keyCode);
        global_keystate[ev.keyCode || ev.which] = true;
    }).keyup(function (ev) {
        global_keystate[ev.keyCode || ev.which] = false;
        global_keystate["LAST_KEY_INFO"] = {
            val: ev.keyCode || ev.which,
            stamp: new Date().getTime()
        };
    });

}

ClientEngine.prototype.Loop = function () {
    this.Clear();
    this.Update();
    this.Draw();
    this.Queue();

    if (!lastReqTime) {
        lastReqTime = new Date().getTime();
        fps = 0;
    }

    var delta = (new Date().getTime() - lastReqTime) / 1000;
    lastReqTime = new Date().getTime();
    fps = 1 / delta;

    if (this.showFps) {
        ctx.font = "10px Georgia";
        ctx.fillStyle = "#ff0";
        ctx.fillText(parseInt(fps, 10) + "fps", globalWidth - 40, 12);
        ctx.fillStyle = "#0f0";
        ctx.fillText(parseInt(delta * 1000, 10) + "ms", globalWidth - 40, 27);
    }

};

ClientEngine.prototype.Clear = function () {
    ctx.clearRect(0, 0, globalWidth, globalHeight);
};

ClientEngine.prototype.Update = function () {

	this.BuildRenderState();
	
	/*
    this.missiles.forEach(function (obj, ix, arr) {
        obj.Update();
    });

    this.explosions.forEach(function (obj, ix, arr) {
        obj.Update();
    });
	*/
	
    this.tanks.forEach(function (obj, ix, arr) {
        obj.Update();
    });

    this.tanks.forEach(function (obj, ix, arr) {
        obj.gun.Update();
    });

};

ClientEngine.prototype.Draw = function () {

    // show the name screen
    if (this.clientTank == null){
            
        //console.log("draw");
        ctx.beginPath();
				
        if (global_imgs.getPercentage() >= 100) { 
            
            ctx.drawImage(global_imgs.loginBg, 0, 0); 

            if(!this.loginKeyManager.isDone){

                this.loginKeyManager.Draw(lastReqTime);

            } else if (!this.chooseTankManager.isDone){
                
                this.chooseTankManager.Draw(this.loginKeyManager.userCharacters);

            }else{
				console.log("LOAD NEW TANK!!");
				global_socket.emit("LoadNewTank");
            }
        } else {
            var txtLoading = "LOADING: " + global_imgs.getPercentage() + "%";
            var textMeasurement = ctx.measureText(txtLoading);
            var txtCoords = {x: globalWidth / 2 - 455, y: globalHeight / 2};
            ctx.font = "60px 'Press Start 2P', Georgia";
            ctx.fillStyle = "#fff";
            ctx.strokeStyle = "#000";
            ctx.lineWidth = 10;
            ctx.strokeText(txtLoading, txtCoords.x, txtCoords.y);
            ctx.fillText(txtLoading, txtCoords.x, txtCoords.y);        
        }
        
        ctx.closePath();        

        
    } 
    // draw the tank field/tanks
    else {
        ctx.beginPath();

		ctx.drawImage(global_imgs.imgBg, 0, 0);
        
        ctx.lineWidth = 1;
        ctx.strokeStyle = "#000";
        ctx.rect(0, 0, globalWidth, globalHeight);
        ctx.stroke();

        // draw the "exploded"/dead tanks
        this.tanks.forEach(function (obj, ix, arr) {
            if (obj.isExploded) {
                obj.Draw();
            }
        });

        this.tanks.forEach(function (obj, ix, arr) {
            if (!obj.isExploded) {
                obj.Draw();
                obj.gun.Draw();
            }
        });

		this.v2Missiles.forEach(function(obj,ix,arr){
			obj.Draw();
		});
		
		this.v2Explosions.forEach(function(obj,ix,arr){
			obj.Draw();
		});
		
		/*
        this.missiles.forEach(function (obj, ix, arr) {
            obj.Draw();
        });

        this.explosions.forEach(function (obj, ix, arr) {
            obj.Draw();
        });
		*/
		
    }
    

};

ClientEngine.prototype.Queue = function () {

    var self = this;

    //if (this.tanks.length == 0) {
    //    this.tanks.push(new Tank(200, 300, "red", 180));
    //}

    if (this.clientTank == null){
    
        if(!this.loginKeyManager.isDone){
            this.loginKeyManager.Queue(global_keystate["LAST_KEY_INFO"]);
        } else {
            this.chooseTankManager.Queue(global_keystate["LAST_KEY_INFO"], this.loginKeyManager.doneStamp);
        }
        

    } else {
        // once our tank is destroyed it can't fire (issue #1). Check damage, not
        // isExploded: a destroyed client tank leaves this.tanks, so Update() no
        // longer runs on it and isExploded never flips
        if (global_keystate[this.KEY_SPACE] && this.clientTank && this.clientTank.damage < 1.0) {

            if (this.timer_missiles != null) {
                clearTimeout(this.timer_missiles);
            }

            this.timer_missiles = setTimeout(function () {

                self.tanks.forEach(function (obj, ix, arr) {
                    if (obj.color == self.clientTank.color) {
					
						global_socket.emit("Fire Missile");
					
                        //self.missiles.push(new Missile(obj));
                    }
                });

            }, 50);

        }

        // movement was tuned at 1px (3px with shift) per frame on a 60Hz
        // screen; scale by elapsed time so it's the same speed at any frame rate
        var frameNow = window.performance.now(),
            frameSecs = this.lastFrameAt === null ? 0 : Math.min((frameNow - this.lastFrameAt) / 1000, 0.1);
        this.lastFrameAt = frameNow;

        var speed = (global_keystate[this.KEY_SHIFT] ? 3 : 1) * 60 * frameSecs;
            
        var newTankAngle = null, newTankX = null, newTankY;

        if (global_keystate[this.KEY_LEFT] && global_keystate[this.KEY_UP]) { // up + left

            newTankAngle = Helpers.GetRadians(-135);
            newTankY = this.clientTank.y - speed;
            newTankX = this.clientTank.x - speed;
                
        }
        else if (global_keystate[this.KEY_LEFT] && global_keystate[this.KEY_DOWN]) { // down + left

            newTankAngle = Helpers.GetRadians(-45);
            newTankY = this.clientTank.y + speed;
            newTankX = this.clientTank.x - speed;

        } else if (global_keystate[this.KEY_RIGHT] && global_keystate[this.KEY_UP]) { // up + right

            newTankAngle = Helpers.GetRadians(135);
            newTankY = this.clientTank.y - speed;
            newTankX = this.clientTank.x + speed;

        } else if (global_keystate[this.KEY_RIGHT] && global_keystate[this.KEY_DOWN]) { // down + right

            newTankAngle = Helpers.GetRadians(45);
            newTankY = this.clientTank.y + speed;
            newTankX = this.clientTank.x + speed;

        }
        else {

            if (global_keystate[this.KEY_UP]) {

                newTankAngle = Helpers.GetRadians(180);
                newTankY = this.clientTank.y - speed;
                newTankX = this.clientTank.x;
                tankMoved = true;
            }

            if (global_keystate[this.KEY_DOWN]) {

                newTankAngle = Helpers.GetRadians(0);
                newTankY = this.clientTank.y + speed;
                newTankX = this.clientTank.x;
                tankMoved = true;

            }

            if (global_keystate[this.KEY_LEFT]) {

                newTankAngle = Helpers.GetRadians(-90);
                newTankY = this.clientTank.y;
                newTankX = this.clientTank.x - speed;
                tankMoved = true;

            }

            if (global_keystate[this.KEY_RIGHT]) {

                newTankAngle = Helpers.GetRadians(90);
                newTankY = this.clientTank.y;
                newTankX = this.clientTank.x + speed;
                tankMoved = true;

            }
        }
		
        if (newTankAngle != null && this.clientTank.damage < 1.0) {

            if (newTankX < 0) { newTankX = this.clientTank.x; }
            if (newTankY < 0) { newTankY = this.clientTank.y; }
            if (newTankY + this.clientTank.height > globalHeight) { newTankY = globalHeight - this.clientTank.height; }
            if (newTankX + this.clientTank.width > globalWidth) { newTankX = globalWidth - this.clientTank.width; }

            // catch all scenario (i.e. a bug occurred)
            if (newTankX < 0) { newTankX = 1; }
            if (newTankY < 0) { newTankY = 1; }

            // move our own tank right away instead of waiting for the server
            // to echo it back; ReconcileClientTank corrects it if the server
            // disagrees (e.g. it rejected the move)
            var priorTankVals = { angle: this.clientTank.angle, y: this.clientTank.y, x: this.clientTank.x };

            this.SetClientTankPosition(newTankX, newTankY, newTankAngle);

            // same collision rule as the server, so we don't drive into a
            // tank only to be snapped back a round trip later
            var clientTank = this.clientTank,
                clientTankPolygonCoords = clientTank.GetPolygonCoords();

            this.tanks.forEach(function (obj, ix, arr) {
                if (obj.socketId != clientTank.socketId && !obj.isExploded && obj.width > 0
                    && !isNaN(clientTankPolygonCoords[0].x)
                    && Helpers.DoPolygonsIntersect(clientTankPolygonCoords, obj.GetPolygonCoords())) {
                    self.SetClientTankPosition(priorTankVals.x, priorTankVals.y, priorTankVals.angle);
                }
            });
        }

        this.SendClientTankPosition(frameNow);

		/*
        this.missiles.forEach(function (obj, ix, arr) {
            var hitInfo = obj.Queue(self.tanks);
                
            // if remove, create explosion and remove missile
            if (obj.remove) {

                if (hitInfo.hitTank) {
                    hitInfo.hitTank.TakeDamage(hitInfo.hit);
                }
                var deg = Helpers.GetDegreesFromRadians(obj.angle);
                    
                // 0 <---> -90 => right, top right, up
                // 225 <---> 180 => top left, left
                // 90 <---> 135 => bottom left, bottom
                // 45 <---> 0 => bottom right, right


                //#region x/y for explosion (we need to offset to compensate for the explosion sprite)
                var x = obj.width / 2 + obj.x - 50,
                    y = obj.height / 2 + obj.y;

                if (x > globalWidth) { x = globalWidth - obj.width / 2; }
                if (x < 0) { x = obj.width / 2; }
                if (y > globalHeight) { y = globalHeight - obj.height / 2; }
                if (y < 0) { y = obj.height / 2; }

                switch (obj.direction.toUpperCase().trim()) {
                    case "LEFT": x = obj.x - 127 / 2 + 20; y = obj.y - 11; break;
                    case "UP LEFT": x = obj.x - 127 / 2 + 20; y = obj.y - 33; break;
                    case "UP": x = obj.x - 127 / 2 + 48; y = obj.y - 33; break;
                    case "UP RIGHT": x = obj.x - 127 / 2 + 62; y = obj.y - 33; break;
                    case "RIGHT": x = obj.x - 127 / 2 + 55; y = obj.y - 5; break;
                    case "DOWN RIGHT": x = obj.x - 127 / 2 + 48; y = obj.y + 3; break;
                    case "DOWN": x = obj.x - 127 / 2 + 38; y = obj.y + 3; break;
                    case "DOWN LEFT": x = obj.x - 127 / 2 + 38; y = obj.y + 3; break;
                }
                    
                if (y < 0) y = -60;
                    
                self.explosions.push(new Explosion(x, y, obj.angle, obj.id));
                //#endregion

                self.missiles.splice(ix, 1);
            }
	
        });
		*/
		
        this.tanks.forEach(function (obj, ix, arr) {
            obj.gun.Queue();
        });
		
		/*
        this.explosions.forEach(function (obj, ix, arr) {
            obj.Queue();
            if (obj.remove) { self.explosions.splice(ix, 1); }
        });
		*/
		
    }

    window.requestAnimationFrame(function () {
        self.Loop()
    });
};

ClientEngine.INPUT_SEND_HZ = 30;     // how often our position goes to the server
ClientEngine.INTERP_DELAY_MS = 100;  // how far in the past other objects are drawn (~2 server updates)

ClientEngine.prototype.SetClientTankPosition = function (x, y, angle) {
    this.clientTank.x = x;
    this.clientTank.y = y;
    this.clientTank.angle = angle;
    this.clientTank.gun.x = x;
    this.clientTank.gun.y = y;
    this.clientTank.gun.angle = -angle;
};

// send our position at a fixed rate (and only when it changed), instead of
// once per animation frame
ClientEngine.prototype.SendClientTankPosition = function (now) {
    var tank = this.clientTank,
        interval = 1000 / ClientEngine.INPUT_SEND_HZ;

    if (now - this.lastSentAt < interval) { return; }
    if (this.lastSent && this.lastSent.x == tank.x && this.lastSent.y == tank.y && this.lastSent.angle == tank.angle) { return; }

    var seq = ++this.inputSeq;
    this.lastSent = { x: tank.x, y: tank.y, angle: tank.angle };
    this.pendingInputs[seq] = this.lastSent;
    // step by whole intervals so frame timing doesn't push the rate below 30/s
    this.lastSentAt = Math.max(this.lastSentAt + interval, now - interval);

    global_socket.emit("UpdatePosition", {
        angle: tank.angle,
        y: tank.y,
        x: tank.x,
        seq: seq
    });
};

// compare what the server says about our tank with what we predicted, and
// snap to the server's position only when it really disagrees
ClientEngine.prototype.ReconcileClientTank = function (serverTanks) {
    var self = this,
        tank = this.clientTank,
        serverTank = null;

    if (tank == null) { return; }

    serverTanks.forEach(function (obj) {
        if (obj.socketId == self.socketId) { serverTank = obj; }
    });
    if (serverTank == null) { return; }

    var lastSeq = serverTank.lastSeq || 0,
        expected = this.pendingInputs[lastSeq];

    for (var seq in this.pendingInputs) {
        if (Number(seq) <= lastSeq) { delete this.pendingInputs[seq]; }
    }

    var differs = function (a) {
        var dAngle = Math.abs(Helpers.GetRadians(serverTank.angle) - a.angle);
        return !(Math.abs(serverTank.x - a.x) < 0.5 && Math.abs(serverTank.y - a.y) < 0.5 && dAngle < 0.01);
    };

    var shouldSnap = expected
        ? differs(expected)  // server didn't accept the move we sent (e.g. collision)
        : (Object.keys(this.pendingInputs).length == 0 && differs(tank)); // nothing in flight, e.g. just spawned

    if (shouldSnap) {
        this.SetClientTankPosition(serverTank.x, serverTank.y, Helpers.GetRadians(serverTank.angle));
        this.pendingInputs = {};
        this.lastSent = { x: tank.x, y: tank.y, angle: tank.angle };
    }
};

// pick the two buffered snapshots around "now - INTERP_DELAY_MS" (in server
// time) and blend between them, so other tanks and missiles move smoothly
// at any frame rate no matter when packets arrive
ClientEngine.prototype.BuildRenderState = function () {
    var self = this,
        snapshots = this.snapshots;

    if (this.clientTank == null || snapshots.length == 0) { return; }

    var renderT = Date.now() - this.serverClockOffset - ClientEngine.INTERP_DELAY_MS;

    // drop snapshots we've moved past (keep the one just before renderT)
    while (snapshots.length > 2 && snapshots[1].t <= renderT) { snapshots.shift(); }

    var older = snapshots[0],
        newer = snapshots.length > 1 && older.t <= renderT ? snapshots[1] : null,
        latest = snapshots[snapshots.length - 1],
        alpha = 0;

    if (newer) { alpha = Math.max(0, Math.min(1, (renderT - older.t) / (newer.t - older.t))); }

    var lerp = function (a, b) { return a + (b - a) * alpha; },
        findBy = function (list, match) {
            for (var i = 0; list && i < list.length; i++) { if (match(list[i])) { return list[i]; } }
            return null;
        },
        applyDamage = function (tank, damageList) {
            var dmg = findBy(damageList, function (d) { return d.socketId == tank.socketId; });
            if (dmg) { tank.damage = dmg.damage; tank.hits = dmg.hits; }
        };

    var newTankList = [];

    older.tanks.forEach(function (dataTank) {

        // our own (living) tank is drawn where we predicted it, with the
        // newest damage info so it stops moving as soon as it's destroyed
        if (dataTank.socketId == self.socketId) {
            applyDamage(self.clientTank, latest.damage);
            self.clientTank.playerName = dataTank.userName;
            if (self.clientTank.damage < 1.0) {
                newTankList.push(self.clientTank);
                return;
            }
        }

        var next = newer ? findBy(newer.tanks, function (t) { return t.socketId == dataTank.socketId; }) : null,
            x = next ? lerp(dataTank.x, next.x) : dataTank.x,
            y = next ? lerp(dataTank.y, next.y) : dataTank.y,
            angle = next && alpha >= 0.5 ? next.angle : dataTank.angle;

        var theTank = new Tank(x, y, dataTank.color, angle, dataTank.socketId, dataTank.userName);
        theTank.gun.angle = -Helpers.GetRadians(angle);
        applyDamage(theTank, older.damage);

        newTankList.push(theTank);
    });

    this.tanks = newTankList;

    this.v2Missiles = [];
    older.missiles.forEach(function (obj) {
        if (obj.remove) { return; }

        var next = newer ? findBy(newer.missiles, function (m) { return m.id == obj.id && m.fromTankId == obj.fromTankId; }) : null;

        if (next) {
            obj = $.extend(true, {}, obj, {
                xCenter: lerp(obj.xCenter, next.xCenter),
                yCenter: lerp(obj.yCenter, next.yCenter),
                flameInfo: {
                    xCenter: lerp(obj.flameInfo.xCenter, next.flameInfo.xCenter),
                    yCenter: lerp(obj.flameInfo.yCenter, next.flameInfo.yCenter)
                }
            });
        }

        self.v2Missiles.push(new V2_Missile(obj));
    });

    // explosions don't move; show the frame from the nearer snapshot
    this.v2Explosions = [];
    (newer && alpha >= 0.5 ? newer : older).explosions.forEach(function (obj) {
        var v2Explosion = new V2_Explosion(obj);
        if (!v2Explosion.remove) { self.v2Explosions.push(v2Explosion); }
    });
};

clientEngine = new ClientEngine();
clientEngine.Loop();

//#endregion
