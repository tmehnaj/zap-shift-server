const express = require("express");
const app = express();
const cors = require("cors");
require('dotenv').config();
const stripe = require('stripe')(process.env.STRIPE_SECRET);
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const admin = require("firebase-admin");

const serviceAccount = require("./zap-shift-firebase-admin-sdk.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const port = process.env.PORT || 3000;
const crypto = require("crypto");

function generateTrackingId() {
  const prefix = "PRCL"; // your brand prefix
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, ""); // YYYYMMDD
  const random = crypto.randomBytes(3).toString("hex").toUpperCase(); // 6-char random hex

  return `${prefix}-${date}-${random}`;
}




//middleware
app.use(express.json());
app.use(cors());
const verifyFirebaseToken = async (req, res, next) => {
  const token = req.headers.authorization;
  // console.log(token);
  if (!token) {
    return res.status(401).json({ message: "unauthorized access" });
  }

  try {
    const idToken = token.split(' ')[1];
    const decoded = await admin.auth().verifyIdToken(idToken);
    // console.log('decoded in the verify ', decoded);
    req.decoded_email = decoded.email;
    next();
  } catch (err) {
    return res.status(401).json({ message: "unauthorized access" });
  }


}



const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@customcluster.mlvrouu.mongodb.net/?appName=CustomCluster`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});


async function run() {
  try {
    // Connect the client to the server	(optional starting in v4.7)
    await client.connect();
    const db = client.db("zap_shift_db");
    const usersCollection = db.collection('users');
    const parcelCollection = db.collection('parcel');
    const paymentCollection = db.collection('payments');
    const ridersCollection = db.collection('riders');
    const trackingCollection = db.collection('tracking');

    //admin verify middlewAre

    const verifyAdmin = async (req, res, next) => {
      const email = req.decoded_email;
      const query = { email };
      const user = await usersCollection.findOne(query);

      if (!user || user?.role !== 'admin') {
        return res.status(403).json({ message: 'forbidden access' });
      }

      next();
    }

    const verifyRider = async (req, res, next) => {
      const email = req.decoded_email;
      const query = { email };
      const user = await userCollection.findOne(query);

      if (!user || user.role !== 'rider') {
        return res.status(403).send({ message: 'forbidden access' });
      }

      next();
    }

    const logTracking = async (trackingId, status) => {
      const log = {
        trackingId,
        status,
        details: status.split('_').join(' '),
        createdAt: new ObjectId()
      }

      const result = await trackingCollection.insertOne(log);
      return result;
    }

    //riders related api
    app.get('/riders', async (req, res) => {
      const { status, district, workStatus } = req.query;
      const query = {};
      if (status) {
        query.status = status;
      }
      if (district) {
        query.district = district;
      }

      if (workStatus) {
        query.workStatus = workStatus;
      }

      const cursor = ridersCollection.find(query).sort({ createdAt: -1 });
      const result = await cursor.toArray();
      res.send(result);
    })



    app.get('/riders/delivery-per-day', async (req, res) => {
      const email = req.query.email;
      // aggregate on parcel
      const pipeline = [
        {
          $match: {
            riderEmail: email,
            deliveryStatus: "parcel_delivered"
          }
        },
        {
          $lookup: {
            from: "tracking",
            localField: "trackingId",
            foreignField: "trackingId",
            as: "parcel_trackings"
          }
        },
        {
          $unwind: "$parcel_trackings"
        },
        {
          $match: {
            "parcel_trackings.status": "parcel_delivered"
          }
        },
        {
          // convert timestamp to YYYY-MM-DD string
          $addFields: {
            deliveryDay: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$parcel_trackings.createdAt"
              }
            }
          }
        },
        {
          // group by date
          $group: {
            _id: "$deliveryDay",
            deliveredCount: { $sum: 1 }
          }
        }
      ];

      const result = await parcelsCollection.aggregate(pipeline).toArray();
      res.send(result);
    })



    app.post('/riders', async (req, res) => {
      const rider = req.body;
      rider.status = 'pending';
      rider.createdAt = new Date();

      const result = await ridersCollection.insertOne(rider);
      res.send(result);
    })

    app.patch(`/riders/:id`, verifyFirebaseToken, async (req, res) => {
      const query = { _id: new ObjectId(req.params.id) };
      const status = req.body.status;
      if (status === 'approved') {
        workStatus = 'available';
      } else {
        workStatus = '';
      }
      const updateDoc = {
        $set: {
          status: status,
          workStatus: workStatus,
        }
      }
      const result = await ridersCollection.updateOne(query, updateDoc);
      if (status === 'approved') {
        const email = req.body.email;
        const filter = { email };
        const updateInfo = {
          $set: {
            role: 'rider',
          }
        }
        const userResult = await usersCollection.updateOne(filter, updateInfo);
      }


      res.send(result);
    })


    // app.delete(`/riders/:id`, async (req, res) => {
    //   const id = req.params.id;
    //   const query = { _id: new ObjectId(id) };
    //   const result = await ridersCollection.deleteOne(query);
    //   res.send(result);
    // })


    //users api
    app.get('/users/:id', async (req, res) => {

    })

    app.get('/users/:email/role', async (req, res) => {
      const email = req.params.email;
      const query = { email };
      const result = await usersCollection.findOne(query);
      res.send({ role: result?.role || 'user' });
    })
    app.patch('/users/:id/role', verifyFirebaseToken, verifyAdmin, async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const roleInfo = req.body;
      const update = {
        $set: {
          role: roleInfo.role,
        }
      }

      const result = await usersCollection.updateOne(query, update);
      res.send(result);

    })

    app.get('/users', verifyFirebaseToken, async (req, res) => {
      const search = req.query.searchText;
      const query = {};
      if (search) {
        query.$or = [
          { displayName: { $regex: search, $options: 'i' } },
          { email: { $regex: search, $options: 'i' } }
        ];
      }

      // if(query){
      //   const cursor = usersCollection.find(query).sort({createdAt: -1}).limit(4);
      // const result = await cursor.toArray();
      // }
      const cursor = usersCollection.find(query).sort({ createdAt: -1 }).limit(4);
      const result = await cursor.toArray();
      res.send(result);
    })

    app.post('/users', async (req, res) => {
      const user = req.body;
      user.role = 'user';
      user.createdAt = new Date();

      const isUserExists = await usersCollection.findOne({ email: user.email });
      if (isUserExists) {
        return res.json({ message: 'user already exists' });
      }

      const result = await usersCollection.insertOne(user);
      res.send(result);
    })

    //parcel api
    //get api for parcel for certain user
    app.get("/parcels", async (req, res) => {
      const query = {};
      const { email } = req.query;
      const { deliveryStatus } = req.query;
      if (email) {
        query.senderEmail = email;
      }

      if (deliveryStatus) {
        query.deliveryStatus = deliveryStatus;
      }
      const options = { sort: { createdAt: -1 } };
      const cursor = parcelCollection.find(query, options);
      const result = await cursor.toArray();
      res.send(result);
    })

    app.get('/parcels/rider', async (req, res) => {
      const { riderEmail, deliveryStatus } = req.query;
      const query = {};
      if (riderEmail) {
        query.riderEmail = riderEmail;
      }
      if (deliveryStatus !== 'parcel_delivered') {
        // query.deliveryStatus = {$in: ['driver_assigned', 'rider_arriving']}
        query.deliveryStatus = { $nin: ['parcel_delivered'] }
      }
      else {
        query.deliveryStatus = deliveryStatus;
      }


      const cursor = parcelCollection.find(query);
      const result = await cursor.toArray();

      res.send(result);

    })

    app.get("/parcels/:id", async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await parcelCollection.findOne(query);
      res.send(result);
    })

    app.patch('/parcels/:id/status', async (req, res) => {
      const { deliveryStatus, riderId, trackingId } = req.body;
      const query = { _id: new ObjectId(req.params.id) };
      const update = {
        $set: {
          deliveryStatus: deliveryStatus,
        }
      }
      const result = await parcelCollection.updateOne(query, update);


      if (deliveryStatus === 'parcel_delivered') {
        // update rider information
        const riderQuery = { _id: new ObjectId(riderId) }
        const riderUpdatedDoc = {
          $set: {
            workStatus: 'available',
          }
        }
        const riderResult = await ridersCollection.updateOne(riderQuery, riderUpdatedDoc);
      }

      //add tracking
      logTracking(trackingId, deliveryStatus);
      res.send(result);
    })

    app.get('/parcels/delivery-status/stats', async (req, res) => {
      const pipeline = [
        {
          $group: {
            _id: '$deliveryStatus',
            count: { $sum: 1 },
          }
        },
        {
          $project: {
            status: '$_id',
            count: 1,
          }
        }
      ]

      const result = await parcelCollection.aggregate(pipeline).toArray();
      res.send(result);
    })

    app.patch('/parcels/:id', async (req, res) => {
      const { riderId, riderName, riderEmail, trackingId } = req.body;
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const updateParcel = {
        $set: {
          deliveryStatus: 'driver_assigned',
          riderId,
          riderEmail,
          riderName,
        }
      }
      const result = await parcelCollection.updateOne(query, updateParcel);

      //update rider workstatus

      const riderQuery = { _id: new ObjectId(riderId) };
      const riderWorkStatusUpdate = {
        $set: {
          workStatus: 'In_Delivery',
        }
      }
      const riderResult = await ridersCollection.updateOne(riderQuery, riderWorkStatusUpdate);
      //add tracking
      logTracking(trackingId, 'driver_assigned');
      res.send(riderResult);
    })
    //get api for parcel
    // app.get("/parcels", async(req,res)=>{
    //     const query = {};

    //     const cursor = parcelCollection.find(query);
    //     const result = await cursor.toArray();
    //     res.send(result);
    // })


    //post api for parcel
    app.post("/parcels", async (req, res) => {
      const parcel = req.body;
      parcel.createdAt = new Date();
      const trackingId = generateTrackingId();
      parcel.trackingId = trackingId;

      //add tracking id 
      logTracking(trackingId, 'parcel-created');
      const result = await parcelCollection.insertOne(parcel);
      res.send(result);
    })

    //delete parcel
    app.delete('/parcels/:id', async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await parcelCollection.deleteOne(query);
      res.send(result);
    })


    // payment api

    app.post('/payment-checkout-session', async (req, res) => {
      const paymentInfo = req.body;
      const amount = parseInt(paymentInfo.cost) * 100;

      const session = await stripe.checkout.sessions.create({
        line_items: [
          {
            price_data: {
              currency: 'usd',
              unit_amount: amount,
              product_data: {
                name: `Please pay for: ${paymentInfo.parcelName}`,
              }
            },
            quantity: 1,
          },
        ],
        mode: 'payment',
        metadata: {
          parcelId: paymentInfo.parcelId,
          parcelName: paymentInfo.parcelName,
          trackingId: paymentInfo.trackingId,
        },
        customer_email: paymentInfo.senderEmail,
        success_url: `${process.env.SITE_DOMAIN}/dashboard/payment-success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.SITE_DOMAIN}/dashboard/payment-cancelled`,
      });

      res.send({ url: session.url });
    })


    app.patch("/payment-success", async (req, res) => {
      const sessionId = req.query.session_id;
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      // console.log('session retrieve', session);
      const transactionId = session.payment_intent;
      const query = { transactionId: transactionId }

      const paymentExist = await paymentCollection.findOne(query);
      console.log(paymentExist);
      if (paymentExist) {

        return res.send({
          message: 'already exists',
          transactionId,
          trackingId: paymentExist.trackingId,
          customer_email: session.customer_email,
          parcelName: session.metadata.parcelName,
        })
      }

      //stop 2times same payment store issue
      // const transactionId = session.payment_intent;
      // const queryForTransactionId = {transactionId: transactionId} ;
      // const isPaymentExists = await paymentCollection.findOne(queryForTransactionId);
      // console.log(isPaymentExists);

      // if(isPaymentExists){
      //   return res.send({
      //     message: 'already exists',
      //     trackingId: isPaymentExists.trackingId,
      //     transactionId,
      //   })
      // }



      // const trackingId = generateTrackingId();

      if (session.payment_status === 'paid') {
        const id = session.metadata.parcelId;
        const trackingId = session.metadata.trackingId;
        const query = { _id: new ObjectId(id) };
        const update = {
          $set: {
            paymentStatus: 'paid',
            deliveryStatus: 'pending-pickup',
          }
        }
        const result = await parcelCollection.updateOne(query, update);




        const payment = {
          amount: session.amount_total / 100,
          currency: session.currency,
          customer_email: session.customer_email,
          parcelId: session.metadata.parcelId,
          parcelName: session.metadata.parcelName,
          transactionId: session.payment_intent,
          paymentStatus: session.payment_status,
          trackingId: trackingId,
          paidAt: new Date(),
        }

        if (session.payment_status === 'paid') {
          //add tracking
          logTracking(trackingId, 'pending-pickup');

          const resultPayment = await paymentCollection.insertOne(payment);
          res.send({
            success: true,
            modifyParcel: result,
            paymentInfo: resultPayment,
            trackingId: trackingId,
            transactionId: session.payment_intent,
            customer_email: session.customer_email,
            parcelName: session.metadata.parcelName,
          });
        }


      }

      //  res.send({success: false});
    })


    app.get('/payments', verifyFirebaseToken, async (req, res) => {
      const email = req.query.email;
      console.log({ email, decoded_mail: req.decoded_email })
      const query = {};
      if (email) {
        query.customer_email = email;
        //check email with token email
        if (email !== req.decoded_email) {
          return res.status(403).json({ message: 'forbidden access' });
        }

      }

      const cursor = paymentCollection.find(query).sort({ paidAt: -1 });
      const result = await cursor.toArray();
      res.send(result);
    })


    //tracking api
    app.get('/trackings/:trackingId/logs', async (req, res) => {
      const trackingId = req.params.trackingId;
      const query = { trackingId };
      const result = await trackingCollection.find(query).toArray();
      res.send(result);
    })

    // Send a ping to confirm a successful connection
    await client.db("admin").command({ ping: 1 });
    console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
    // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);




app.get('/', (req, res) => {
  res.send("hello from zap-shift");
})

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
})