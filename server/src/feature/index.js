const express = require('express');
const bodyParser = require('body-parser');
const app = express();

const port = 3000;

app.get('/', (req, res) => {
    let user = {
        name: 'John Doe',
        age: 30,
        email: 'john.doe@example.com'
    }
    res.json(user);
});

app.post('/user',(req, res) => {
    res.send(req.body);
});

app.listen(port, (req, res) => {
    console.log(`Server is running on port ${port}`);
});